export interface ValidationResult<T extends string = string> {
  readonly valid: boolean;
  readonly errors: Partial<Record<T, string>>;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmail(value: string): boolean {
  return EMAIL_REGEX.test(value.trim());
}

export function isValidPhone(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (!/^[+\d\s().-]+$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

export function validateOrderForm(values: {
  name: string;
  phone: string;
  email: string;
  address: string;
}): ValidationResult<"name" | "phone" | "email" | "address"> {
  const errors: Partial<Record<"name" | "phone" | "email" | "address", string>> = {};

  if (values.name.trim().length < 2) {
    errors.name = "Please enter the recipient’s full name (at least 2 characters).";
  }
  if (!isValidPhone(values.phone)) {
    errors.phone = "Please enter a valid phone number (7–15 digits).";
  }
  if (!isValidEmail(values.email)) {
    errors.email = "Please enter a valid email address for order summary confirmation.";
  }
  if (values.address.trim().length < 10) {
    errors.address = "Please enter a complete delivery address including city and postal code.";
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateInstitutionalForm(values: {
  organisationName: string;
  contactPerson: string;
  email: string;
  phone: string;
  requirements: string;
}): ValidationResult<"organisationName" | "contactPerson" | "email" | "phone" | "requirements"> {
  const errors: Partial<Record<"organisationName" | "contactPerson" | "email" | "phone" | "requirements", string>> = {};

  if (values.organisationName.trim().length < 2) {
    errors.organisationName = "Please enter your organisation name.";
  }
  if (values.contactPerson.trim().length < 2) {
    errors.contactPerson = "Please enter the contact person’s full name.";
  }
  if (!isValidEmail(values.email)) {
    errors.email = "Please enter a valid official email address.";
  }
  if (values.phone.trim() && !isValidPhone(values.phone)) {
    errors.phone = "Please enter a valid phone number (7–15 digits) or leave blank.";
  }
  if (values.requirements.trim().length < 8) {
    errors.requirements = "Please briefly describe your requirements (at least 8 characters).";
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateContactForm(values: {
  name: string;
  email: string;
  phone: string;
  message: string;
}): ValidationResult<"name" | "email" | "phone" | "message"> {
  const errors: Partial<Record<"name" | "email" | "phone" | "message", string>> = {};

  if (values.name.trim().length < 2) {
    errors.name = "Please enter your name.";
  }
  if (!isValidEmail(values.email)) {
    errors.email = "Please enter a valid email address.";
  }
  if (values.phone.trim() && !isValidPhone(values.phone)) {
    errors.phone = "Please enter a valid phone number (7–15 digits) or leave blank.";
  }
  if (values.message.trim().length < 10) {
    errors.message = "Please enter a message of at least 10 characters.";
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateNewsletterEmail(email: string): ValidationResult<"email"> {
  if (!isValidEmail(email)) {
    return { valid: false, errors: { email: "Please enter a valid email address." } };
  }
  return { valid: true, errors: {} };
}
