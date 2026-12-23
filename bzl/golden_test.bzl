"""Compare checked-in files with generated output and provide a repair target."""

load("@aspect_bazel_lib//lib:diff_test.bzl", "diff_test")
load("//py/copy_to_workspace:copy_to_workspace.bzl", "copy_to_workspace")

def golden_test(
        name,
        src,
        golden,  # must be a file in this package.
        **kwargs):
    """Compare a workspace file with generated output and add a .fix target.

    Args:
        name: Name of the comparison test.
        src: Checked-in file relative to this package.
        golden: Generated reference file in this package.
        **kwargs: Additional diff_test attributes.
    """
    diff_test(
        name = name,
        file1 = src,
        file2 = golden,
        **kwargs
    )

    package = native.package_name()

    if package != "":
        package += "/"

    copy_to_workspace(
        name = name + ".fix",
        src = golden,
        dst = package + src,
    )
