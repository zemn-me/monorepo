"""Generate npm package manifests from Bazel dependencies and bundle metadata."""

load("//js:rules.bzl", "js_run_binary")

def package_json(name, targets, template, version, depSpec, bundle_metafile):
    """Generate package.json and a separate manifest for dependency changes.

    Args:
        name: Manifest generation target.
        targets: Roots of the Bazel dependency query.
        template: Package fields to merge into the generated manifest.
        version: File containing the package version.
        depSpec: Output path for the dependency manifest.
        bundle_metafile: Bundler metadata identifying external imports.
    """
    query_expression = "deps(set(" + " ".join([str(Label("//" + native.package_name()).relative(target)) for target in targets]) + "), 1)"
    genquery_name = name + "_deps"
    native.genquery(
        name = genquery_name,
        scope = targets,
        expression = query_expression,
    )

    js_run_binary(
        name = name,
        tool = "//js/npm/package_json:gen_pkgjson_bin",
        srcs = [
            "//:package_json",
            genquery_name,
            "//js/npm/package_json:gen_pkgjson",
            template,
            version,
            bundle_metafile,
        ],
        args = [
            "--out",
            "../../../$(execpath package_new.json)",
            "--base",
            "../../../$(location //:package_json)",
            "--query",
            "../../../$(location " + genquery_name + ")",
            "--merge",
            "../../../$(location " + template + ")",
            "--version",
            "../../../$(location " + version + ")",
            "--package_name",
            native.package_name(),
            "--depOnlyOut",
            "../../../$(execpath " + depSpec + ")",
            "--metafile",
            "../../../$(execpath " + bundle_metafile + ")",
        ],
        outs = ["package_new.json", depSpec],
    )
