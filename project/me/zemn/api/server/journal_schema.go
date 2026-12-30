package apiserver

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/xeipuuv/gojsonschema"
	apiSpec "github.com/zemn-me/monorepo/project/me/zemn/api"
)

// Go reflection loses OpenAPI enums and bounds. Export the reachable API
// schemas instead so the agent sees the same wire contract as API clients.
var journalCurationOutputSchema = sync.OnceValues(func() (map[string]any, error) {
	spec, err := openapi3.NewLoader().LoadFromData([]byte(apiSpec.Spec))
	if err != nil {
		return nil, err
	}
	definitions, err := journalSchemaDefinitions(spec, "JournalCurationResult", "definitions")
	if err != nil {
		return nil, err
	}
	return map[string]any{"$schema": "http://json-schema.org/draft-07/schema#", "$ref": "#/definitions/JournalCurationResult", "definitions": definitions}, nil
})

// Export only the components reachable from this contract. The curator uses
// draft-07 definitions, while MCP uses JSON Schema 2020-12.
func journalSchemaDefinitions(spec *openapi3.T, root, keyword string) (map[string]any, error) {
	definitions := map[string]any{}
	pending := []string{root}
	var rewrite func(any) error
	rewrite = func(value any) error {
		switch value := value.(type) {
		case map[string]any:
			if ref, ok := value["$ref"].(string); ok {
				const prefix = "#/components/schemas/"
				if !strings.HasPrefix(ref, prefix) {
					return fmt.Errorf("unsupported journal schema reference")
				}
				name := strings.TrimPrefix(ref, prefix)
				value["$ref"] = "#/" + keyword + "/" + name
				pending = append(pending, name)
			}
			if value["type"] == "object" {
				value["additionalProperties"] = false
			}
			for key, child := range value {
				if strings.HasPrefix(key, "x-") {
					delete(value, key)
					continue
				}
				if err := rewrite(child); err != nil {
					return err
				}
			}
		case []any:
			for _, child := range value {
				if err := rewrite(child); err != nil {
					return err
				}
			}
		}
		return nil
	}
	for len(pending) > 0 {
		name := pending[0]
		pending = pending[1:]
		if _, ok := definitions[name]; ok {
			continue
		}
		ref := spec.Components.Schemas[name]
		if ref == nil || ref.Value == nil {
			return nil, fmt.Errorf("missing journal schema component %q", name)
		}
		data, err := json.Marshal(ref.Value)
		if err != nil {
			return nil, err
		}
		var definition map[string]any
		if err := json.Unmarshal(data, &definition); err != nil {
			return nil, err
		}
		if err := rewrite(definition); err != nil {
			return nil, err
		}
		definitions[name] = definition
	}
	return definitions, nil
}

type journalTools struct {
	server *mcp.Server
	spec   *openapi3.T
	err    error
}

// MCP requires object roots, so expose the root properties directly.
func (tools *journalTools) schema(name string) map[string]any {
	if tools.err != nil {
		return nil
	}
	defs, err := journalSchemaDefinitions(tools.spec, name, "$defs")
	if err != nil {
		tools.err = err
		return nil
	}
	root := defs[name].(map[string]any)
	delete(defs, name)
	if len(defs) > 0 {
		root["$defs"] = defs
	}
	return root
}

func addJournalTool[In, Out any](tools *journalTools, input, output string, tool *mcp.Tool, handler mcp.ToolHandlerFor[In, Out]) {
	tool.InputSchema = tools.schema(input)
	tool.OutputSchema = tools.schema(output)
	if tools.err == nil {
		mcp.AddTool(tools.server, tool, handler)
	}
}

// Compile the very schema supplied to the agent, so wire constraints have one
// authority. Evidence and cross-document integrity still need corpus checks.
var journalCurationValidator = sync.OnceValues(func() (*gojsonschema.Schema, error) {
	schema, err := journalCurationOutputSchema()
	if err != nil {
		return nil, err
	}
	return gojsonschema.NewSchema(gojsonschema.NewGoLoader(schema))
})

func validateJournalCurationSchema(result JournalCurationResult) error {
	schema, err := journalCurationValidator()
	if err != nil {
		return err
	}
	validation, err := schema.Validate(gojsonschema.NewGoLoader(result))
	if err != nil {
		return fmt.Errorf("cannot validate journal output schema")
	}
	if !validation.Valid() {
		// Validation descriptions can contain private values. Only expose the
		// validator's fixed error category, never the value or field path.
		return fmt.Errorf("journal output violates schema: %s", validation.Errors()[0].Type())
	}
	return nil
}
