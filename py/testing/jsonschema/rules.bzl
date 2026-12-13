"""Tests for JSON documents that declare their schema."""

load("@bazel_skylib//rules:native_binary.bzl", "native_test")

def declared_schema_test(name, src, data = []):
    """Validate a JSON file against its declared schema."""
    anchor = "@schemastore//:package.json"
    native_test(
        name = name,
        size = "small",
        src = "//py/testing/jsonschema:validate",
        args = [
            "$(rootpath {})".format(src),
            "$(rootpath {})".format(anchor),
        ],
        data = [src, anchor, "@schemastore//:schemas"] + data,
    )
