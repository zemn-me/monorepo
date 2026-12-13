"""Tests for JSON documents that declare their schema."""

load("@bazel_skylib//rules:native_binary.bzl", "native_test")

def declared_schema_test(name, src, member = None, data = []):
    """Validate a JSON file or a named member of a tarball against its $schema."""
    anchor = "@schemastore//:package.json"
    native_test(
        name = name,
        size = "small",
        src = "//py/testing/jsonschema:validate",
        args = [
            "$(rootpath {})".format(src),
            "$(rootpath {})".format(anchor),
        ] + ([member] if member else []),
        data = [src, anchor, "@schemastore//:schemas"] + data,
    )
