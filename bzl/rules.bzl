load("@com_github_bazelbuild_buildtools//buildifier:buildifier.bzl", "buildifier_test")

def bazel_lint(name = None, srcs = None, **kwargs):
    buildifier_test(
        name = name,
        srcs = srcs,
        size = "small",
        lint_mode = "warn",
        lint_warnings = ["gazelle-keep"],
        **kwargs
    )
