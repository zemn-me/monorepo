"""Build static or server-rendered Remix/React Router sites from Bazel inputs."""

load("@rules_itest//private:itest.bzl", "itest_service")
load("//js:rules.bzl", "js_binary", "js_run_binary")
load("//js/npm/bundle:rules.bzl", "remix_emit")

def remix_itest_service(name, exe = None, args = [], health_check_timeout = "120s", **kwargs):
    itest_service(
        name = name,
        args = args + ["--port", "$${PORT}"],
        health_check_timeout = health_check_timeout,
        autoassign_port = True,
        exe = exe,
        **kwargs
    )

def remix_itest_service_dev(name, exe = None, args = [], **kwargs):
    itest_service(
        name = name,
        args = args + ["--port", "3000"],
        health_check_timeout = "60s",
        exe = exe,
        **kwargs
    )

def _site_outputs_impl(ctx):
    return [DefaultInfo(files = depset([
        file
        for file in ctx.files.outputs
        if (file.basename == "sourcemaps") == ctx.attr.maps
    ]))]

_site_outputs = rule(
    implementation = _site_outputs_impl,
    attrs = {
        "maps": attr.bool(),
        "outputs": attr.label(mandatory = True),
    },
)

def remix_project(name, srcs, server_entry = None, server = False, **kwargs):
    """Declare the React Router build and its development and production launchers.

    Args:
        name: Alias for the production build.
        srcs: Application modules and assets.
        server_entry: Custom server entry point to bundle.
        server: Whether to build the shared server instead.
        **kwargs: Additional attributes for the build alias.
    """
    if server and server_entry:
        fail("Choose either the shared server or a custom server entry")
    native.filegroup(name = name + "_git_analysis_srcs", srcs = srcs)
    inputs = srcs + ([server_entry, "//:node_modules/esbuild"] if server_entry else []) + [
        "vite.config.mjs",
        "react-router.config.mjs",
        "//ts/remix:tooling",
        "//:node_modules/@react-router/dev",
        "//:node_modules/@react-router/node",
        "//:node_modules/vite",
        "//:node_modules/react",
        "//:node_modules/react-dom",
        "//:node_modules/react-router",
        "//:node_modules/isbot",
        "//:package_json",
    ]
    remix_emit(name = "annotated_js", srcs = srcs)
    production = inputs + [":annotated_js"]
    flags = (["--server-entry", server_entry] if server_entry else []) + (["--server"] if server else [])

    # Integration services must embed their allocated API ports at build time.
    js_binary(
        name = "production_test_server",
        testonly = True,
        fixed_args = ["build-start", native.package_name()] + flags,
        entry_point = "//ts/remix:runner",
        data = production + ["//js/npm/bundle:remix_tools"],
    )
    js_run_binary(
        name = "production_outputs",
        tool = "//ts/remix/build",
        srcs = production,
        args = ["build", native.package_name()] + flags,
        out_dirs = ["build", "sourcemaps"] + (["server_build"] if server_entry else []) + (["server"] if server else []),
    )
    _site_outputs(name = "build", outputs = ":production_outputs")
    _site_outputs(name = "sourcemaps", outputs = ":production_outputs", maps = True)
    js_binary(
        name = "dev",
        # Vite loaded by the CLI and config must resolve to the same module instance.
        patch_node_fs = False,
        entry_point = "//ts/remix:runner",
        data = inputs,
        fixed_args = ["dev", native.package_name()],
    )
    js_binary(
        name = "start",
        entry_point = "//ts/remix:runner",
        data = [":build", "//ts/remix:tooling"],
        fixed_args = ["start", native.package_name()] + (["--server"] if server else []),
    )
    native.alias(name = name, actual = ":build", **kwargs)
