export function createUserRepository(pool) {
  return {
    async create({ nama, email, passwordHash, role }) {
      const { rows } = await pool.query(
        `INSERT INTO users (nama, email, password_hash, role)
         VALUES ($1, $2, $3, $4)
         RETURNING id, nama, email, role, created_at, updated_at`,
        [nama, email, passwordHash, role]
      );
      return rows[0];
    },

    async findPublicById(id) {
      const { rows } = await pool.query(
        `SELECT id, nama, email, role, created_at, updated_at
         FROM users
         WHERE id = $1`,
        [id]
      );
      return rows[0] || null;
    },

    async findWithPasswordByEmail(email) {
      const { rows } = await pool.query(
        `SELECT id, nama, email, password_hash, role, created_at
         FROM users
         WHERE LOWER(email) = LOWER($1)`,
        [email]
      );
      return rows[0] || null;
    },
  };
}

