"""Run an integration test with its service logs available on failure."""

load("@rules_itest//private:itest.bzl", "service_test")

def service_port(name):
    """Use the same fully qualified label that rules_itest records for the service."""
    return "$${%s}" % native.package_relative_label(name)

def _quiet_test_impl(ctx):
    runner = ctx.executable.runner
    ctx.actions.expand_template(
        template = ctx.file._script,
        output = ctx.outputs.executable,
        substitutions = {"{{RUNNER}}": runner.short_path},
        is_executable = True,
    )
    runfiles = ctx.runfiles(files = [runner]).merge_all([
        ctx.attr.runner[DefaultInfo].default_runfiles,
        ctx.attr._bash_runfiles[DefaultInfo].default_runfiles,
    ])
    return [
        DefaultInfo(runfiles = runfiles),
        ctx.attr.runner[RunEnvironmentInfo],
        coverage_common.instrumented_files_info(ctx, dependency_attributes = ["runner"]),
    ]

quiet_test = rule(
    doc = "Capture a test runner's output and replay it when the runner fails.",
    implementation = _quiet_test_impl,
    test = True,
    attrs = {
        "runner": attr.label(cfg = "target", executable = True, mandatory = True),
        "_bash_runfiles": attr.label(default = "@bazel_tools//tools/bash/runfiles"),
        # Bazel runs coverage collection on this public test, outside svcinit.
        "_lcov_merger": attr.label(
            default = configuration_field(fragment = "coverage", name = "output_generator"),
            cfg = "exec",
        ),
        "_script": attr.label(default = ":quiet_test.sh", allow_single_file = True),
    },
)

def quiet_service_test(name, services, test, **kwargs):
    """Run the services and the dependent test as one output-capture boundary."""
    runner = name + "_service_runner"
    service_test(
        name = runner,
        services = services,
        test = test,
        tags = ["manual"],
        target_compatible_with = kwargs.get("target_compatible_with", []),
        visibility = ["//visibility:private"],
    )
    quiet_test(name = name, runner = ":" + runner, **kwargs)
