"""Tests for JSON documents that declare their schema."""

load("@bazel_skylib//rules:native_binary.bzl", "native_test")

def declared_schema_test(name, src, path = "", data = []):
    """Validate a JSON file, optionally at path within a directory target."""
    anchor = "@schemastore//:package.json"
    native_test(
        name = name,
        size = "small",
        src = "//py/testing/jsonschema:validate",
        args = [
            "$(rootpath {})".format(src) + ("/" + path if path else ""),
            "$(rootpath {})".format(anchor),
        ],
        data = [src, anchor, "@schemastore//:schemas"] + data,
    )
