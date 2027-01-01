package apiserver

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	jose "github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
	"github.com/zemn-me/monorepo/project/me/zemn/api/server/auth"
)

// Bind cancellation to this signing operation only. The server is shared.
type tokenSigner struct {
	ctx context.Context
	key signingKey
}

func (s tokenSigner) Public() *jose.JSONWebKey { return &s.key.public }
func (s tokenSigner) Algs() []jose.SignatureAlgorithm {
	return []jose.SignatureAlgorithm{jose.MLDSA65}
}

func (s tokenSigner) SignPayload(msg []byte, alg jose.SignatureAlgorithm) ([]byte, error) {
	if alg != jose.MLDSA65 {
		return nil, jose.ErrUnsupportedAlgorithm
	}
	// KMS Sign accepts at most 4096 bytes in RAW mode, before the signature.
	if len(msg) > 4096 {
		return nil, errors.New("JWT signing input exceeds KMS RAW message limit")
	}
	return s.key.sign(s.ctx, msg)
}

func (s *Server) IssueJWT(ctx context.Context, claims any) (string, error) {
	signer, err := jose.NewSigner(jose.SigningKey{
		Algorithm: jose.MLDSA65,
		Key:       tokenSigner{ctx: ctx, key: s.signingKey},
	}, nil)
	if err != nil {
		return "", err
	}
	payload, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	obj, err := signer.Sign(payload)
	if err != nil {
		return "", err
	}
	return obj.CompactSerialize()
}

// Verify only locally issued tokens. The protected kid must match the
// configured key and cannot direct discovery or select another algorithm.
func (s *Server) verifyJWT(raw string, dest ...any) error {
	token, err := jwt.ParseSigned(raw, []jose.SignatureAlgorithm{jose.MLDSA65})
	if err != nil {
		return err
	}
	if len(token.Headers) != 1 || token.Headers[0].KeyID != s.signingKey.public.KeyID {
		return errors.New("unexpected JWT signing key")
	}
	return token.Claims(s.signingKey.public.Key, dest...)
}

func (s *Server) verifySiteToken(raw, issuer string) (*auth.IDToken, error) {
	var claims jwt.Claims
	var identity auth.IDToken
	if err := s.verifyJWT(raw, &claims, &identity); err != nil {
		return nil, err
	}
	if claims.Expiry == nil || claims.Subject == "" {
		return nil, errors.New("missing site token expiry or subject")
	}
	if err := claims.ValidateWithLeeway(jwt.Expected{
		Issuer: issuer, AnyAudience: jwt.Audience{zemnMeClient}, Time: time.Now(),
	}, 0); err != nil {
		return nil, err
	}
	return &identity, nil
}
