import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { refreshAccess, verifyOtp } from './auth.service';
import type { OtpVerifyInput, RefreshInput } from '../../shared/schemas';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

export const otpRequest: RequestHandler = asyncHandler(async (_req, res) => {
  res.status(200).json({ ok: true });
});

export const otpVerify: RequestHandler = asyncHandler(async (req, res) => {
  const { phone, firebaseIdToken } = req.body as OtpVerifyInput;
  const { user, tokens } = await verifyOtp(phone, firebaseIdToken);
  res.status(200).json({
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    user,
  });
});

export const refresh: RequestHandler = asyncHandler(async (req, res) => {
  const { refreshToken } = req.body as RefreshInput;
  const { accessToken } = await refreshAccess(refreshToken);
  res.status(200).json({ accessToken });
});
