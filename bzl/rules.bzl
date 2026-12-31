"""Check Starlark formatting and all Buildifier warnings, including prohibited Gazelle directives."""

load("@com_github_bazelbuild_buildtools//buildifier:buildifier.bzl", "buildifier_test")

def bazel_lint(name = None, srcs = None, **kwargs):
    buildifier_test(
        name = name,
        srcs = (srcs or []) + ["//:REPO.bazel"],
        size = "small",
        lint_mode = "warn",
        lint_warnings = ["all"],
        **kwargs
    )
