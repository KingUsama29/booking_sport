import bcrypt from 'bcryptjs';
import { conflict, notFound, unauthorized } from '@booking-sport/shared';

// Precomputed valid 60-char bcrypt hash (cost 10) used to keep login failure
// timing uniform when an email does not exist (anti-enumeration timing defense).
const DUMMY_BCRYPT_HASH = '$2a$10$zvvU4EXNaIzebd127Q1BGeaMNjbEaebLI4gHDsWjM/uIi/F.mclce';
const BCRYPT_ROUNDS = 10;

export function createUserService(userRepository) {
  return {
    async register({ nama, email, password, role = 'customer' }) {
      const normalizedEmail = email.trim().toLowerCase();
      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

      try {
        return await userRepository.create({
          nama: nama.trim(),
          email: normalizedEmail,
          passwordHash,
          role,
        });
      } catch (err) {
        if (err && err.code === '23505') {
          throw conflict('Email sudah terdaftar.', 'EMAIL_ALREADY_REGISTERED');
        }
        throw err;
      }
    },

    async getProfile(userId) {
      const user = await userRepository.findPublicById(userId);
      if (!user) {
        throw notFound('Pengguna tidak ditemukan.', 'USER_NOT_FOUND');
      }
      return user;
    },

    async verifyCredentials({ email, password }) {
      const normalizedEmail = email.trim().toLowerCase();
      const user = await userRepository.findWithPasswordByEmail(normalizedEmail);

      if (!user) {
        await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
        throw unauthorized('Email atau password salah.', 'INVALID_CREDENTIALS');
      }

      const valid = await bcrypt.compare(password, user.password_hash);
      if (!valid) {
        throw unauthorized('Email atau password salah.', 'INVALID_CREDENTIALS');
      }

      return {
        id: user.id,
        nama: user.nama,
        email: user.email,
        role: user.role,
      };
    },
  };
}

