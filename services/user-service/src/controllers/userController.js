import { asyncHandler } from '@booking-sport/shared';

export function createUserController(userService) {
  return {
    register: asyncHandler(async (req, res) => {
      const user = await userService.register(req.body);
      res.status(201).json({ data: user });
    }),

    me: asyncHandler(async (req, res) => {
      const user = await userService.getProfile(req.user.id);
      res.status(200).json({ data: user });
    }),

    verifyCredentials: asyncHandler(async (req, res) => {
      const user = await userService.verifyCredentials(req.body);
      res.status(200).json({ data: user });
    }),

    getByIdInternal: asyncHandler(async (req, res) => {
      const user = await userService.getProfile(req.params.id);
      res.status(200).json({ data: user });
    }),
  };
}

