const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_CHARS_REGEX = /^[+\d\s().-]+$/;
const SKU_REGEX = /^\d{3}$/;
const REFERENCE_REGEX = /^[A-Z0-9-]{6,40}$/;

export const CURRENCIES = new Set(["INR", "USD", "GBP"]);
export const INSTITUTIONAL_TYPES = new Set([
  "hospitality",
  "healthcare",
  "corporate",
  "export",
  "distributor",
  "private_label",
]);
export const CONTACT_TOPICS = new Set(["general", "order", "clinical", "press"]);
export const ORDER_STATUSES = new Set([
  "pending",
  "confirmed",
  "packed",
  "dispatched",
  "delivered",
  "cancelled",
]);
export const INSTITUTIONAL_STATUSES = new Set(["new", "reviewing", "quoted", "closed"]);
export const CONTACT_STATUSES = new Set(["new", "in_progress", "resolved"]);
export const PRODUCT_STATUSES = new Set(["live", "development"]);
export const SORT_OPTIONS = new Set(["sku", "name", "price-asc", "price-desc"]);

export function validateProductUpdateInput(body) {
  const errors = {};
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: { body: "Invalid request payload." } };
  }
  const hasPrice = Object.prototype.hasOwnProperty.call(body, "priceINR");
  const hasStatus = Object.prototype.hasOwnProperty.call(body, "status");
  if (!hasPrice && !hasStatus) {
    return { valid: false, errors: { body: "Provide priceINR or status to update." } };
  }

  let priceINR;
  if (hasPrice) {
    if (typeof body.priceINR !== "number" || !Number.isInteger(body.priceINR) || body.priceINR < 0 || body.priceINR > 100000) {
      errors.priceINR = "Price must be a whole number between 0 and 100,000 INR.";
    } else {
      priceINR = body.priceINR;
    }
  }

  let status;
  if (hasStatus) {
    if (typeof body.status !== "string" || !PRODUCT_STATUSES.has(body.status.trim())) {
      errors.status = "Status must be 'live' or 'development'.";
    } else {
      status = body.status.trim();
    }
  }

  if (status === "live" && hasPrice && priceINR <= 0) {
    errors.priceINR = "Active ('live') formulations must have a price greater than 0 INR.";
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return { valid: true, data: { priceINR, status } };
}

function asCleanString(value, maxLen = 500) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

export function isValidEmail(email) {
  return typeof email === "string" && email.length <= 254 && EMAIL_REGEX.test(email.trim());
}

export function isValidPhone(phone) {
  if (typeof phone !== "string") return false;
  const trimmed = phone.trim();
  if (!trimmed || !PHONE_CHARS_REGEX.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

export function isValidSku(sku) {
  return typeof sku === "string" && SKU_REGEX.test(sku.trim());
}

export function isValidReferenceId(ref) {
  return typeof ref === "string" && REFERENCE_REGEX.test(ref.trim().toUpperCase());
}

export function validateOrderInput(body) {
  const errors = {};
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: { body: "Invalid request payload." } };
  }

  const rawCustomer = body.customer;
  if (!rawCustomer || typeof rawCustomer !== "object" || Array.isArray(rawCustomer)) {
    return { valid: false, errors: { customer: "Customer details are required." } };
  }

  const name = asCleanString(rawCustomer.name, 120);
  const phone = asCleanString(rawCustomer.phone, 32);
  const email = asCleanString(rawCustomer.email, 254);
  const address = asCleanString(rawCustomer.address, 600);
  const notes = asCleanString(rawCustomer.notes, 500);

  if (name.length < 2) errors.name = "Please enter the recipient’s full name (at least 2 characters).";
  if (!isValidPhone(phone)) errors.phone = "Please enter a valid phone number (7–15 digits).";
  if (!isValidEmail(email)) errors.email = "Please enter a valid email address for order confirmation.";
  if (address.length < 10) errors.address = "Please enter a complete delivery address including city and postal code.";

  const currencyPreference = typeof body.currencyPreference === "string" && CURRENCIES.has(body.currencyPreference)
    ? body.currencyPreference
    : "INR";

  if (!Array.isArray(body.items) || body.items.length === 0) {
    errors.items = "Order request must include at least one active product.";
  } else if (body.items.length > 30) {
    errors.items = "Order request cannot exceed 30 distinct line items.";
  }

  const mergedItems = new Map();
  if (Array.isArray(body.items) && body.items.length <= 30) {
    for (const rawItem of body.items) {
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
        errors.items = "Invalid line item format.";
        break;
      }
      const sku = typeof rawItem.sku === "string" ? rawItem.sku.trim() : "";
      const qtyRaw = rawItem.quantity ?? rawItem.qty;
      const qty = typeof qtyRaw === "number" && Number.isInteger(qtyRaw) ? qtyRaw : NaN;
      if (!isValidSku(sku)) {
        errors.items = `Invalid SKU format: ${sku.slice(0, 12) || "empty"}.`;
        break;
      }
      if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
        errors.items = `Quantity for SKU ${sku} must be a whole number between 1 and 50.`;
        break;
      }
      const prev = mergedItems.get(sku) || 0;
      if (prev + qty > 50) {
        errors.items = `Combined quantity for SKU ${sku} cannot exceed 50.`;
        break;
      }
      mergedItems.set(sku, prev + qty);
    }
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    data: {
      currencyPreference,
      customer: { name, phone, email, address, notes: notes || undefined },
      items: Array.from(mergedItems.entries()).map(([sku, quantity]) => ({ sku, quantity })),
    },
  };
}

export function validateInstitutionalInput(body) {
  const errors = {};
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: { body: "Invalid request payload." } };
  }

  const organisationName = asCleanString(body.organisationName, 160);
  const organisationType = asCleanString(body.organisationType, 40);
  const contactPerson = asCleanString(body.contactPerson, 120);
  const email = asCleanString(body.email, 254);
  const phone = asCleanString(body.phone, 32);
  const monthlyVolume = asCleanString(body.monthlyVolume, 120);
  const requirements = asCleanString(body.requirements, 2000);

  if (organisationName.length < 2) errors.organisationName = "Please enter your organisation name.";
  if (!INSTITUTIONAL_TYPES.has(organisationType)) errors.organisationType = "Please select a valid organisation category.";
  if (contactPerson.length < 2) errors.contactPerson = "Please enter the contact person’s full name.";
  if (!isValidEmail(email)) errors.email = "Please enter a valid official email address.";
  if (phone && !isValidPhone(phone)) errors.phone = "Please enter a valid phone number (7–15 digits) or leave blank.";
  if (requirements.length < 8) errors.requirements = "Please briefly describe your requirements (at least 8 characters).";

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    data: {
      organisationName,
      organisationType,
      contactPerson,
      email,
      phone,
      monthlyVolume,
      requirements,
    },
  };
}

export function validateContactInput(body) {
  const errors = {};
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: { body: "Invalid request payload." } };
  }

  const name = asCleanString(body.name, 120);
  const email = asCleanString(body.email, 254);
  const phone = asCleanString(body.phone, 32);
  const topic = asCleanString(body.topic, 32) || "general";
  const message = asCleanString(body.message, 2000);

  if (name.length < 2) errors.name = "Please enter your name.";
  if (!isValidEmail(email)) errors.email = "Please enter a valid email address.";
  if (phone && !isValidPhone(phone)) errors.phone = "Please enter a valid phone number (7–15 digits) or leave blank.";
  if (!CONTACT_TOPICS.has(topic)) errors.topic = "Please select a valid enquiry topic.";
  if (message.length < 10) errors.message = "Please enter a message of at least 10 characters.";

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    data: { name, email, phone, topic, message },
  };
}

export function validateNewsletterInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: { email: "Please enter a valid email address." } };
  }
  const email = asCleanString(body.email, 254);
  if (!isValidEmail(email)) {
    return { valid: false, errors: { email: "Please enter a valid email address." } };
  }
  return { valid: true, data: { email } };
}

export function validateAdminClaimInput(body) {
  const errors = {};
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: { body: "Invalid request payload." } };
  }
  const email = asCleanString(body.email, 254);
  const password = typeof body.password === "string" ? body.password : "";

  if (!isValidEmail(email)) errors.email = "Please enter a valid admin email address.";
  if (password.length < 10 || password.length > 128) {
    errors.password = "Admin password must be between 10 and 128 characters.";
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }
  return { valid: true, data: { email, password } };
}

export function validateLoginInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: { body: "Invalid request payload." } };
  }
  const password = typeof body.password === "string" ? body.password : "";
  const email = asCleanString(body.email, 254);
  if (!password || password.length > 128) {
    return { valid: false, errors: { password: "Password is required." } };
  }
  return { valid: true, data: { email, password } };
}
