"""Build npm packages and check their public API and release inputs."""

load("@aspect_rules_js//js:defs.bzl", "js_info_files")
load("@rules_pkg//pkg:pkg.bzl", "pkg_tar")
load("//bzl/versioning:rules.bzl", "bump_on_change_test", "release_on_change_test", "semver_version")
load("//js:rules.bzl", "copy_to_bin", "js_test", "pkg_npm")
load("//js/api-extractor:rules.bzl", "api_extractor")
load("//js/npm/bundle:rules.bzl", "npm_bundle", "npm_entry")
load("//js/npm/package_json:rules.bzl", "package_json")
load("//py:rules.bzl", "py_test")
load("//py/testing/jsonschema:rules.bzl", "declared_schema_test")

def _release_files_impl(ctx):
    excluded_paths = {file.path: True for file in ctx.files.exclude}
    return DefaultInfo(files = depset([
        file
        for file in ctx.files.srcs
        if file.owner.workspace_name == "" and file.path not in excluded_paths
    ]))

_release_files = rule(
    implementation = _release_files_impl,
    attrs = {
        "exclude": attr.label_list(allow_files = True),
        "srcs": attr.label_list(allow_files = True),
    },
)

def _release_files_test_impl(ctx):
    release_paths = {file.path: True for file in ctx.attr.release_files[DefaultInfo].files.to_list()}
    leaked = [
        file.path
        for file in ctx.files.forbidden
        if file.path in release_paths
    ]
    script = "#!/bin/sh\n"
    if leaked:
        script += "echo 'forbidden files leaked into npm release inputs: {}' >&2\nexit 1\n".format(", ".join(leaked))
    else:
        script += "exit 0\n"
    ctx.actions.write(ctx.outputs.executable, script, is_executable = True)
    return DefaultInfo(executable = ctx.outputs.executable)

_release_files_test = rule(
    implementation = _release_files_test_impl,
    test = True,
    attrs = {
        "forbidden": attr.label_list(allow_files = True),
        "release_files": attr.label(mandatory = True),
    },
)

def npm_pkg(
        name,
        pkg_json_base,
        srcs = [],
        deps = [],
        files = [],
        # Needed so that something shows on NPM
        readme = None,
        version_lock = None,
        api_lock = None,
        release_lock = None,
        major_version = None,
        minor_version = None,
        patch_version = None,
        test_version_on_main = False,
        entry_point = None,
        tgz = None,
        # Whenever I finally refactor ts_project to use proper output types
        # this will be removable.
        visibility = None):
    """Bundle a typed npm package and declare its release checks.

    Args:
        name: Publishable package target.
        pkg_json_base: Template for package.json.
        srcs: Compiled projects to bundle.
        deps: Additional package dependencies.
        files: Extra files to ship in the package.
        readme: README displayed by npm.
        version_lock: Package checksum file when using separate locks.
        api_lock: API checksum file when using separate locks.
        release_lock: Combined release manifest, if used.
        major_version: File containing the major version.
        minor_version: File containing the minor version.
        patch_version: File containing the patch version.
        test_version_on_main: Whether to run release checks on main.
        entry_point: TypeScript source defining the public API.
        tgz: Optional alias for the package tarball.
        visibility: Visibility of the published targets.
    """
    external_api_root = entry_point[:entry_point.rfind(".")]
    external_api_dts_root = external_api_root + ".d.ts"

    dep_spec_name = name + "_deps.json"

    semver_version(
        name = name + "_version",
        major = major_version,
        minor = minor_version,
        patch = patch_version,
        visibility = visibility,
    )

    copy_to_bin(name = name + "_template", srcs = [pkg_json_base])
    npm_entry(
        name = name + "_entry",
        module = external_api_root + ".js",
        source = entry_point,
        template = ":" + name + "_template",
        version = ":" + name + "_version",
    )
    npm_bundle(name = "bundle", srcs = srcs, entry = ":" + name + "_entry", entry_point = external_api_root + ".js")

    pkg_json_name = name + "_package_json"
    package_json(
        name = pkg_json_name + "_gen",
        targets = deps + srcs,
        template = pkg_json_base,
        version = ":" + name + "_version",
        depSpec = dep_spec_name,
        bundle_metafile = "bundle.meta.json",
    )

    copy_to_bin(
        name = pkg_json_name,
        # Select only the package manifest; the sibling dependency manifest is
        # release metadata and must not leak into the published tarball.
        srcs = ["package_new.json"],
    )

    declared_schema_test(
        name = name + "_manifest_schema_test",
        src = ":" + pkg_json_name,
    )

    js_info_files(
        name = name + "_types",
        srcs = srcs + deps,
        include_npm_sources = True,
        include_sources = False,
        include_transitive_sources = False,
        include_transitive_types = True,
    )

    api_extractor(
        name = name + "_extracted_api",
        entry_point = external_api_dts_root,
        srcs = srcs + deps + [name + "_types"],
        report = "api_gen.md",
        public_trimmed_rollup = "public.d.ts",
    )

    js_info_files(
        name = name + "_subpath_types",
        srcs = srcs,
        include_sources = False,
        include_types = True,
        include_transitive_sources = False,
        include_npm_sources = False,
    )

    pkg_npm(
        name = name,
        allow_overwrites = True,
        publishable = True,
        srcs = deps + [
            ":" + name + "_subpath_types",
            ":bundle",
            pkg_json_name,
            "public.d.ts",
            readme,
        ] + files,
        exclude_srcs_patterns = ["bundle.meta.json", "index.d.ts", "index.d.ts.map"],
        replace_prefixes = {
            "bundled/": "",
            "package_new.json": "package.json",
            "public.d.ts": "index.d.ts",
        },
        visibility = visibility,
    )

    js_test(
        name = name + "_sourcemaps_test",
        size = "small",
        entry_point = "//js/npm:check_sourcemaps.js",
        args = ["$(rootpath :" + name + ")", "$(rootpath :bundle.meta.json)"],
        data = [":" + name, ":bundle.meta.json", "//js/npm:npm"],
    )

    # npm applies its own file selection after Bazel assembles the package.
    py_test(
        name = name + "_publish_test",
        size = "small",
        srcs = ["//js/npm:publish_test.py"],
        main = "//js/npm:publish_test.py",
        args = ["$(rootpath //js/npm:publish)", "$(rootpath :" + name + ")"],
        data = ["//js/npm:publish", ":" + name],
    )

    pkg_tar(
        name = name + "_tar",
        srcs = [name],
        extension = ".tgz",
        out = name + ".tgz",
        visibility = visibility,
    )

    native.filegroup(
        name = name + "_publish_data",
        srcs = [
            name,
            name + "_tar",
            name + "_version",
        ],
        visibility = visibility,
    )

    if tgz != None:
        native.alias(
            name = tgz,
            actual = name + "_tar",
            visibility = visibility,
        )

    _release_files(
        name = name + "_version_lock_files",
        exclude = ["//:package_json", "bundle.meta.json"],
        srcs = srcs + files + [":bundle", dep_spec_name, readme],
    )

    _release_files_test(
        name = name + "_release_inputs_test",
        size = "small",
        forbidden = ["//:package_json"],
        release_files = ":" + name + "_version_lock_files",
    )

    if release_lock:
        release_on_change_test(
            name = name + "_release",
            api = ["api_gen.md"],
            dependencies = [dep_spec_name],
            package = [":" + name + "_version_lock_files"],
            version = [major_version, minor_version, patch_version],
            lock = release_lock,
            run_on_main = test_version_on_main,
        )
    else:
        bump_on_change_test(
            name = name + "_version_lock",
            srcs = [":" + name + "_version_lock_files"],
            version = minor_version,
            run_on_main = test_version_on_main,
            version_lock = version_lock,
        )

        bump_on_change_test(
            name = name + "_api_change_lock",
            srcs = ["api_gen.md"],
            version = major_version,
            run_on_main = test_version_on_main,
            version_lock = api_lock,
        )

#   external_api_root = entry_point[:entry_point.find(".")]
#   external_api_dts_root = external_api_root + ".d.ts"

#   # file containing just deps for this package
#   # this is needed to determine if a dep version has changed
#   # since if this is the case, we have to publish a new
#   # minor version
#   dep_spec_name = name + "_deps.json"

#   semver_version(
#       name = "version",
#       major = major_version,
#       minor = minor_version,
#       patch = patch_version,
#   )

#   pkg_json_name = name + "_package_json"
#   package_json(
#       name = pkg_json_name + "_gen",
#       # Won't be srcs I am fairly sure? because srcs are never
#       # generated and so can't have deps
#       # nevermind, cause of weird rules_js semantics i added
#       # srcs too.
#       targets = deps + srcs,
#       template = pkg_json_base,
#       version = ":version",
#       depSpec = dep_spec_name,
#   )

#   copy_to_bin(
#       name = pkg_json_name,
#       srcs = [pkg_json_name + "_gen"],
#   )

#   copy_to_directory(
#       name = name + "_dir",
#       srcs = srcs + deps + [pkg_json_name, "public.d.ts", readme],
#       replace_prefixes = {
#           "public.d.ts": "index.d.ts",
#       },
#   )

#   pkg_tar(
#       name = name + "_tar",
#       srcs = [name + "_dir"],
#       extension = ".tgz",
#       out = name + ".tgz",
#   )

#   ####
#   # TODO: probably re-do this test.
#   ####
#   # npm.npm_test(
#   #    name = name + ".publish_test",
#   #    data = [name + "_dir"],
#   #    args = ["publish", "$(location " + name + "_dir)", "--dry-run", "--cache", "$$TMPDIR"],
#   #)

#   pkg_srcs = srcs
#   pkg_deps = deps + [pkg_json_name]
#   pkg_npm(
#       name = name,
#       srcs = [name + "_dir"],
#       visibility = visibility,
#   )

#   # vestigial functionality from rules_js
#   if tgz != None:
#       native.alias(
#           name = tgz,
#           actual = name + ".pack",
#       )

#   exclude_all_external_rule(
#       name = "version_lock_files",
#       srcs = pkg_srcs + [dep_spec_name, readme],
#   )

#   # Test that ensures at least a minor bump happens when
#   # a change in files occurs.
#   bump_on_change_test(
#       name = "version_lock",
#       srcs = [":version_lock_files"],
#       version = minor_version,
#       run_on_main = test_version_on_main,
#       version_lock = version_lock,
#   )

#   # Test that ensures that a major bump happens when a change
#   # in API schema occurs.
#   bump_on_change_test(
#       name = "api_change_lock",
#       srcs = ["api_gen.md"],
#       version = major_version,
#       run_on_main = test_version_on_main,
#       version_lock = api_lock,
#   )
