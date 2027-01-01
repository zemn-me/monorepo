package apiserver

import (
	"context"
	"crypto/mldsa"
	"crypto/x509"
	"errors"
	"os"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/kms"
	"github.com/aws/aws-sdk-go-v2/service/kms/types"
	jose "github.com/go-jose/go-jose/v4"
)

type signingKey struct {
	public jose.JSONWebKey
	sign   func(context.Context, []byte) ([]byte, error)
}

func tokenPublicKey(id string, pub *mldsa.PublicKey) jose.JSONWebKey {
	return jose.JSONWebKey{Key: pub, KeyID: id, Algorithm: string(jose.MLDSA65), Use: "sig"}
}

func provisionSigningKey(ctx context.Context, cfg aws.Config) (signingKey, error) {
	id := os.Getenv("OIDC_JWT_KMS_KEY_ID")
	if id != "" {
		return kmsSigningKey(ctx, kms.NewFromConfig(cfg), id)
	}
	if os.Getenv("AWS_LAMBDA_FUNCTION_NAME") != "" {
		return signingKey{}, errors.New("missing OIDC_JWT_KMS_KEY_ID")
	}
	// Local servers and tests use the same algorithm without AWS credentials.
	key, err := mldsa.GenerateKey(mldsa.MLDSA65())
	if err != nil {
		return signingKey{}, err
	}
	return signingKey{
		public: tokenPublicKey("local", key.PublicKey()),
		sign: func(_ context.Context, msg []byte) ([]byte, error) {
			return key.Sign(nil, msg, &mldsa.Options{})
		},
	}, nil
}

type signingKMS interface {
	GetPublicKey(context.Context, *kms.GetPublicKeyInput, ...func(*kms.Options)) (*kms.GetPublicKeyOutput, error)
	Sign(context.Context, *kms.SignInput, ...func(*kms.Options)) (*kms.SignOutput, error)
}

func kmsSigningKey(ctx context.Context, client signingKMS, id string) (signingKey, error) {
	// Fetch once at cold start. A base64 ML-DSA public key alone would use
	// most of Lambda's 4 KiB environment budget.
	out, err := client.GetPublicKey(ctx, &kms.GetPublicKeyInput{KeyId: &id})
	if err != nil {
		return signingKey{}, err
	}
	key, err := x509.ParsePKIXPublicKey(out.PublicKey)
	if err != nil {
		return signingKey{}, err
	}
	pub, ok := key.(*mldsa.PublicKey)
	if !ok || pub.Parameters() != mldsa.MLDSA65() {
		return signingKey{}, errors.New("OIDC signing key must be ML-DSA-65")
	}
	return signingKey{
		public: tokenPublicKey(id, pub),
		sign: func(ctx context.Context, msg []byte) ([]byte, error) {
			output, err := client.Sign(ctx, &kms.SignInput{
				KeyId:            &id,
				Message:          msg,
				MessageType:      types.MessageTypeRaw,
				SigningAlgorithm: types.SigningAlgorithmSpecMlDsaShake256,
			})
			if err != nil {
				return nil, err
			}
			if len(output.Signature) != mldsa.MLDSA65SignatureSize {
				return nil, errors.New("unexpected KMS signature length")
			}
			return output.Signature, nil
		},
	}, nil
}
