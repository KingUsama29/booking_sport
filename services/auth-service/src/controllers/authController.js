import { asyncHandler } from '@booking-sport/shared';

export function createAuthController(authService) {
  return {
    login: asyncHandler(async (req, res) => {
      const result = await authService.login({
        email: req.body.email,
        password: req.body.password,
        requestId: req.requestId,
      });
      res.status(200).json({ data: result });
    }),
  };
}

