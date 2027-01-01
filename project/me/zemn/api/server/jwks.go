package apiserver

import (
	"context"
	"encoding/json"

	jose "github.com/go-jose/go-jose/v4"
)

func (s *Server) GetJWKS(_ context.Context, _ GetJWKSRequestObject) (GetJWKSResponseObject, error) {
	// Use go-jose's RFC 9964 AKP encoding, including only the public key.
	encoded, err := json.Marshal(jose.JSONWebKeySet{Keys: []jose.JSONWebKey{s.signingKey.public}})
	if err != nil {
		return nil, err
	}
	var keys JWKS
	if err := json.Unmarshal(encoded, &keys); err != nil {
		return nil, err
	}
	return GetJWKS200JSONResponse(keys), nil
}
