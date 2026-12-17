export class ApiException extends Error {
  public readonly statusCode: number;
  public readonly errors: any[];

  constructor(statusCode: number, message: string, errors: any[] = []) {
    super(message);
    this.statusCode = statusCode;
    this.errors = errors;
    Object.setPrototypeOf(this, new.target.prototype);
    Error.captureStackTrace(this, this.constructor);
  }
}

export class BadRequestException extends ApiException {
  constructor(message: string = "Bad Request", errors: any[] = []) {
    super(400, message, errors);
  }
}

export class UnauthorizedException extends ApiException {
  constructor(message: string = "Unauthorized") {
    super(401, message);
  }
}

export class ForbiddenException extends ApiException {
  constructor(message: string = "Forbidden") {
    super(403, message);
  }
}

export class NotFoundException extends ApiException {
  constructor(message: string = "Resource Not Found") {
    super(404, message);
  }
}

export class ConflictException extends ApiException {
  constructor(message: string = "Conflict") {
    super(409, message);
  }
}

export class ValidationException extends ApiException {
  constructor(errors: any[], message: string = "Validation failed") {
    super(422, message, errors);
  }
}

export class InternalServerException extends ApiException {
  constructor(message: string = "Internal Server Error") {
    super(500, message);
  }
}

// Keep old exports as deprecated aliases temporarily during refactoring to avoid breaking build steps immediately
/** @deprecated Use ApiException */
export const ApiError = ApiException;
/** @deprecated Use BadRequestException */
export const BadRequestError = BadRequestException;
/** @deprecated Use UnauthorizedException */
export const UnauthorizedError = UnauthorizedException;
/** @deprecated Use ForbiddenException */
export const ForbiddenError = ForbiddenException;
/** @deprecated Use NotFoundException */
export const NotFoundError = NotFoundException;
/** @deprecated Use ConflictException */
export const ConflictError = ConflictException;
/** @deprecated Use ValidationException */
export const ValidationError = ValidationException;
/** @deprecated Use InternalServerException */
export const InternalServerError = InternalServerException;
