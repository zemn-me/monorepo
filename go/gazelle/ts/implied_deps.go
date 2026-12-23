package ts

// these naughty packages did not declare
// their deps correctly...
var impliedDeps = map[string][]string{
	"@hookform/resolvers/standard-schema": {"@standard-schema/spec"},
	"@tanstack/react-query":               {"react"},
	"@tanstack/react-query-devtools":      {"@tanstack/query-core"},
	"next":                                {"react-dom"},
	"nuqs/server":                         {"@types/react"},
}
