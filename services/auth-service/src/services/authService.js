import jwt from 'jsonwebtoken';
import { unauthorized } from '@booking-sport/shared';

export function createAuthService({
  userClient,
  jwtPrivateKey,
  jwtIssuer = 'booking-sport-auth',
  jwtAudience = 'booking-sport-api',
  jwtExpiresIn = '1h',
}) {
  if (!jwtPrivateKey) {
    throw new Error('auth-service requires JWT RS256 private key');
  }

  return {
    async login({ email, password, requestId }) {
      let user;
      try {
        const response = await userClient.post(
          '/internal/users/verify-credentials',
          { email, password },
          { requestId }
        );
        user = response.data?.data;
      } catch (err) {
        if (err && err.statusCode === 401) {
          throw unauthorized('Email atau password salah.', 'INVALID_CREDENTIALS');
        }
        throw err;
      }

      if (!user || !user.id || !user.role) {
        throw unauthorized('Email atau password salah.', 'INVALID_CREDENTIALS');
      }

      const accessToken = jwt.sign(
        {
          role: user.role,
          email: user.email,
          nama: user.nama,
        },
        jwtPrivateKey,
        {
          algorithm: 'RS256',
          subject: String(user.id),
          issuer: jwtIssuer,
          audience: jwtAudience,
          expiresIn: jwtExpiresIn,
        }
      );

      const decoded = jwt.decode(accessToken);
      const expiresInSeconds =
        decoded && typeof decoded.exp === 'number' && typeof decoded.iat === 'number'
          ? decoded.exp - decoded.iat
          : 3600;

      return {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: expiresInSeconds,
        user: {
          id: user.id,
          nama: user.nama,
          email: user.email,
          role: user.role,
        },
      };
    },
  };
}

