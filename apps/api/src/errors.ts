export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: { path: string; message: string }[], public extra?: Record<string, unknown>) {
    super(message);
  }
}
export const bad = (msg: string, fields?: { path: string; message: string }[]) => new ApiError(400, "validation_error", msg, fields);
export const notFound = () => new ApiError(404, "not_found", "Not found.");
export const forbidden = (code = "forbidden", msg = "Forbidden.") => new ApiError(403, code, msg);
export const conflict = (code: string, msg: string, extra?: Record<string, unknown>) => new ApiError(409, code, msg, undefined, extra);
