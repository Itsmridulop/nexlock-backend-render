import { Request, Response } from "express";
import { AuthService } from "./auth.service";
import { ApiResponse } from "../../utils/api-response";

const COOKIE_OPTIONS = {
  httpOnly: true,
  // The Admin Panel (Cloudflare) and this API (Render) are different origins, so the
  // refresh-token cookie is sent on a cross-site request. SameSite=Strict (or Lax) is
  // never sent cross-site by the browser, which silently broke the refresh flow and forced
  // a full logout on every access-token expiry. None requires secure:true to work at all.
  secure: true,
  sameSite: "none" as const,
  path: "/",
};

export class AuthController {
  private authService = new AuthService();

  login = async (req: Request, res: Response) => {
    const ipAddress = req.ip || req.socket.remoteAddress;
    const userAgent = req.headers["user-agent"];

    const result = await this.authService.login(req.body, ipAddress, userAgent);

    // Set refresh token in HttpOnly secure cookie
    res.cookie("refreshToken", result.refreshToken, {
      ...COOKIE_OPTIONS,
      maxAge: result.refreshMaxAge,
    });

    // Return access token and user info — never expose refreshToken in response body
    const { refreshToken, refreshMaxAge, ...responseData } = result;
    return ApiResponse.success(res, "Login successful", responseData);
  };

  refresh = async (req: Request, res: Response) => {
    const ipAddress = req.ip || req.socket.remoteAddress;
    const userAgent = req.headers["user-agent"];
    
    // Read refresh token exclusively from HttpOnly cookie
    const token = req.cookies?.refreshToken;

    if (!token) {
      return ApiResponse.failure(res, "Refresh token not found", [], 401);
    }

    const result = await this.authService.refresh(token, ipAddress, userAgent);

    // Rotate refresh token cookie with remaining session lifetime
    res.cookie("refreshToken", result.refreshToken, {
      ...COOKIE_OPTIONS,
      maxAge: result.refreshMaxAge,
    });

    // Return only the new access token — refreshToken stays in cookie
    return ApiResponse.success(res, "Token refreshed successfully", {
      accessToken: result.accessToken,
    });
  };

  logout = async (req: Request, res: Response) => {
    const ipAddress = req.ip || req.socket.remoteAddress;
    const userAgent = req.headers["user-agent"];
    
    // Read refresh token from HttpOnly cookie
    const token = req.cookies?.refreshToken;

    if (token) {
      await this.authService.logout(token, ipAddress, userAgent);
    }

    // Clear the refresh token cookie
    res.clearCookie("refreshToken", { ...COOKIE_OPTIONS });
    return ApiResponse.success(res, "Logout successful");
  };

  forgotPassword = async (req: Request, res: Response) => {
    const ipAddress = req.ip || req.socket.remoteAddress;
    const userAgent = req.headers["user-agent"];

    await this.authService.forgotPassword(req.body.email, ipAddress, userAgent);
    return ApiResponse.success(res, "If the email is registered, a password reset link has been generated");
  };

  resetPassword = async (req: Request, res: Response) => {
    const ipAddress = req.ip || req.socket.remoteAddress;
    const userAgent = req.headers["user-agent"];

    await this.authService.resetPassword(req.body, ipAddress, userAgent);
    return ApiResponse.success(res, "Password reset completed successfully");
  };

  changePassword = async (req: Request, res: Response) => {
    const ipAddress = req.ip || req.socket.remoteAddress;
    const userAgent = req.headers["user-agent"];
    const userId = (req as any).user.userId;

    await this.authService.changePassword(userId, req.body, ipAddress, userAgent);
    return ApiResponse.success(res, "Password changed successfully");
  };

  profile = async (req: Request, res: Response) => {
    const userId = (req as any).user.userId;
    const result = await this.authService.getProfile(userId);
    return ApiResponse.success(res, "Profile retrieved successfully", result);
  };
}
