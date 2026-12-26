import Ajv from "ajv";

const ajv = new Ajv();

/** Thrown for any input that does not match its schema. Never carries the rejected value. */
export class ValidationError extends Error {
  constructor() {
    super("Validation failed");
    this.name = "ValidationError";
  }
}

/** Compile a JSON schema once. The returned function gives back typed data or throws. */
export function validator<T>(schema: object) {
  const matches = ajv.compile<T>(schema);
  return (data: unknown): T => {
    if (!matches(data)) throw new ValidationError();
    return data;
  };
}

/** An object that must contain every listed property and nothing else. */
export function exactly(properties: Record<string, object>) {
  return { type: "object", additionalProperties: false, properties, required: Object.keys(properties) };
}
