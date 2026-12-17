import { Response } from "express";

export class ApiResponse {
  static success<T>(
    res: Response,
    message: string,
    data: T = {} as T,
    statusCode: number = 200,
    meta: Record<string, any> = {}
  ) {
    const requestId = (res.req as any)?.id;
    return res.status(statusCode).json({
      success: true,
      message,
      data,
      meta: {
        requestId: requestId ? String(requestId) : null,
        ...meta,
      },
    });
  }

  static failure(
    res: Response,
    message: string,
    errors: any[] = [],
    statusCode: number = 400,
    meta: Record<string, any> = {}
  ) {
    const requestId = (res.req as any)?.id;
    return res.status(statusCode).json({
      success: false,
      message,
      errors,
      meta: {
        requestId: requestId ? String(requestId) : null,
        ...meta,
      },
    });
  }
}
