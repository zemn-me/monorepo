package apiserver

import (
	"context"
	"crypto/mldsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/kms"
	"github.com/aws/aws-sdk-go-v2/service/kms/types"
	jose "github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
)

type testSigningKMS struct {
	t   *testing.T
	key *mldsa.PrivateKey
}

func (k testSigningKMS) GetPublicKey(_ context.Context, in *kms.GetPublicKeyInput, _ ...func(*kms.Options)) (*kms.GetPublicKeyOutput, error) {
	if aws.ToString(in.KeyId) != "test-key" {
		k.t.Fatal("wrong public key requested")
	}
	der, err := x509.MarshalPKIXPublicKey(k.key.PublicKey())
	return &kms.GetPublicKeyOutput{PublicKey: der}, err
}

func (k testSigningKMS) Sign(ctx context.Context, in *kms.SignInput, _ ...func(*kms.Options)) (*kms.SignOutput, error) {
	if aws.ToString(in.KeyId) != "test-key" || in.SigningAlgorithm != types.SigningAlgorithmSpecMlDsaShake256 || in.MessageType != types.MessageTypeRaw {
		k.t.Fatal("unexpected KMS signing parameters")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	sig, err := k.key.Sign(nil, in.Message, &mldsa.Options{})
	return &kms.SignOutput{Signature: sig}, err
}

func TestMLDSATokenAndPublishedKey(t *testing.T) {
	key, err := mldsa.GenerateKey(mldsa.MLDSA65())
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	signing, err := kmsSigningKey(ctx, testSigningKMS{t, key}, "test-key")
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{signingKey: signing}
	claims := jwt.Claims{
		Issuer: "https://api.zemn.me", Audience: jwt.Audience{zemnMeClient},
		Subject: "test", Expiry: jwt.NewNumericDate(time.Now().Add(time.Hour)),
	}
	raw, err := s.IssueJWT(ctx, claims)
	if err != nil {
		t.Fatal(err)
	}
	if len(raw) <= 4096 || len(raw) > 6144 {
		t.Fatalf("unexpected compact token size: %d", len(raw))
	}
	if _, err := s.verifySiteToken(raw, claims.Issuer); err != nil {
		t.Fatal(err)
	}
	if _, err := s.verifySiteToken(raw, "https://other.example"); err == nil {
		t.Fatal("accepted another issuer")
	}
	response, err := s.GetJWKS(ctx, GetJWKSRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	wire, err := json.Marshal(response)
	if err != nil {
		t.Fatal(err)
	}
	var keys jose.JSONWebKeySet
	if err := json.Unmarshal(wire, &keys); err != nil {
		t.Fatal(err)
	}
	if len(keys.Keys) != 1 || keys.Keys[0].KeyID != "test-key" || keys.Keys[0].Algorithm != "ML-DSA-65" || strings.Contains(string(wire), "\"priv\"") {
		t.Fatal("expected one public ML-DSA-65 key")
	}
	pub, ok := keys.Keys[0].Key.(*mldsa.PublicKey)
	if !ok || !pub.Equal(key.PublicKey()) {
		t.Fatal("JWKS did not publish the KMS public key")
	}
	parts := strings.Split(raw, ".")
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		t.Fatal(err)
	}
	if err := mldsa.Verify(pub, []byte(parts[0]+"."+parts[1]), sig, nil); err != nil {
		t.Fatal(err)
	}
	sig[0] ^= 1
	if err := s.verifyJWT(parts[0]+"."+parts[1]+"."+base64.RawURLEncoding.EncodeToString(sig), &claims); err == nil {
		t.Fatal("accepted tampered signature")
	}
	s.signingKey.public.KeyID = "other"
	if err := s.verifyJWT(raw, &claims); err == nil {
		t.Fatal("accepted mismatched kid")
	}
}

func TestRejectWrongMLDSAParameterSet(t *testing.T) {
	key, err := mldsa.GenerateKey(mldsa.MLDSA44())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := kmsSigningKey(t.Context(), testSigningKMS{t, key}, "test-key"); err == nil {
		t.Fatal("accepted ML-DSA-44 key")
	}
}
