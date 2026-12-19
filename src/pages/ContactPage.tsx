import React, { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useApp } from "../context/AppContext";
import { BRAND_CONFIG, CONTACT_FAQS } from "../data/content";
import { ApiError } from "../services/apiClient";
import { enquiryService } from "../services/enquiryService";
import type { ContactEnquiryPayload } from "../types";
import { validateContactForm } from "../utils/validators";

type ContactFormState = {
  name: string;
  email: string;
  phone: string;
  topic: ContactEnquiryPayload["topic"];
  message: string;
};

const INITIAL_STATE: ContactFormState = {
  name: "",
  email: "",
  phone: "",
  topic: "general",
  message: "",
};

export const ContactPage: React.FC = () => {
  const { showToast } = useApp();
  const [form, setForm] = useState<ContactFormState>(INITIAL_STATE);
  const [errors, setErrors] = useState<Partial<Record<keyof ContactFormState, string>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [resultInfo, setResultInfo] = useState<{ refId: string; notice: string } | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setResultInfo(null);

    const validation = validateContactForm(form);
    if (!validation.valid) {
      setErrors(validation.errors);
      showToast("Please review the highlighted fields before submitting.");
      return;
    }

    setErrors({});
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await enquiryService.submitContact(form);
      setResultInfo({ refId: res.data.referenceId, notice: res.notice });
      setForm(INITIAL_STATE);
      showToast(`Message ${res.data.referenceId} saved.`);
    } catch (err) {
      if (err instanceof ApiError) {
        if (Object.keys(err.fieldErrors).length > 0) {
          setErrors(err.fieldErrors as Partial<Record<keyof ContactFormState, string>>);
        }
        setSubmitError(err.message);
        showToast(err.message);
      } else {
        setSubmitError("Unable to send message right now. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <section className="border-b border-[#12100E]/12 bg-[#EDE5D4] py-14 lg:py-20">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
            Direct Inquiries
          </p>
          <h1 className="mt-2 font-serif-display text-[clamp(2.25rem,4.4vw,3.5rem)] font-normal text-[#12100E]">
            Contact KYORP
          </h1>
          <p className="mt-3 max-w-xl text-[16px] text-[#575046]">
            Corporate headquarters, laboratory partnerships, and client concierge.
          </p>
        </div>
      </section>

      <section className="py-12 lg:py-20">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
            {/* Details */}
            <div className="lg:col-span-6">
              <p className="text-[12px] font-medium tracking-[0.08em] text-[#8A6220]">
                Corporate Office
              </p>
              <h2 className="mt-1.5 font-serif-display text-[32px] font-normal text-[#12100E]">
                {BRAND_CONFIG.legalName}
              </h2>

              <dl className="mt-6 space-y-5 text-[14px] leading-[1.65] text-[#575046]">
                <div>
                  <dt className="font-medium text-[#12100E]">{BRAND_CONFIG.contact.hqTitle}</dt>
                  <dd className="mt-0.5">{BRAND_CONFIG.contact.hqAddress}</dd>
                </div>
                <div>
                  <dt className="font-medium text-[#12100E]">{BRAND_CONFIG.contact.labsTitle}</dt>
                  <dd className="mt-0.5">{BRAND_CONFIG.contact.labsAddress}</dd>
                </div>
                <div>
                  <dt className="font-medium text-[#12100E]">Concierge &amp; Client Care</dt>
                  <dd className="mt-0.5">
                    <a href={`mailto:${BRAND_CONFIG.contact.email}`} className="underline underline-offset-4 hover:text-[#12100E]">
                      {BRAND_CONFIG.contact.email}
                    </a>{" "}
                    ·{" "}
                    <a href={BRAND_CONFIG.contact.phoneHref} className="hover:text-[#12100E]">
                      {BRAND_CONFIG.contact.phone}
                    </a>
                  </dd>
                </div>
                <div>
                  <dt className="font-medium text-[#12100E]">Hours of Operation</dt>
                  <dd className="mt-0.5">{BRAND_CONFIG.contact.hours}</dd>
                </div>
              </dl>

              <div className="mt-8 border border-[#12100E]/12 bg-[#EDE5D4] p-5">
                <svg
                  viewBox="0 0 400 150"
                  className="h-auto w-full"
                  role="img"
                  aria-label="Schematic showing Jaipur Headquarters and Mumbai Labs network"
                >
                  <rect width="400" height="150" fill="#E6DCC6" />
                  <path
                    d="M40 78 Q125 36 205 84 T360 66"
                    stroke="#B98A3E"
                    strokeWidth="1.8"
                    strokeDasharray="4 4"
                    fill="none"
                  />
                  <circle cx="136" cy="62" r="6" fill="#1B2A22" />
                  <circle cx="136" cy="62" r="13" stroke="#B98A3E" strokeWidth="1.4" fill="none" />
                  <text x="156" y="66" fill="#12100E" fontFamily="Jost, sans-serif" fontSize="11" fontWeight="600">
                    JAIPUR HQ
                  </text>
                  <circle cx="256" cy="102" r="6" fill="#1B2A22" />
                  <circle cx="256" cy="102" r="13" stroke="#B98A3E" strokeWidth="1.4" fill="none" />
                  <text x="276" y="106" fill="#12100E" fontFamily="Jost, sans-serif" fontSize="11" fontWeight="600">
                    MUMBAI LABS
                  </text>
                </svg>
                <p className="mt-3 text-center text-[12px] tracking-[0.06em] text-[#8A6220]">
                  Dual Hub Formulation Network
                </p>
              </div>
            </div>

            {/* Form */}
            <div className="lg:col-span-6">
              <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6 sm:p-8">
                <h2 className="font-serif-display text-[28px] font-medium text-[#12100E]">
                  Send a Message
                </h2>
                <p className="mt-1.5 text-[13px] text-[#575046]">
                  Messages are saved securely to the KYORP database and managed via the Admin
                  Console. External email/SMS alerts are not yet configured.
                </p>

                <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
                  <div>
                    <label htmlFor="contact-name" className="block text-[13px] font-medium text-[#12100E]">
                      Your Name *
                    </label>
                    <input
                      id="contact-name"
                      type="text"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="Full Name"
                      aria-invalid={Boolean(errors.name)}
                      className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                    />
                    {errors.name && (
                      <p role="alert" className="mt-1 text-[12px] text-[#9A3A2E]">
                        {errors.name}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="contact-email" className="block text-[13px] font-medium text-[#12100E]">
                        Email Address *
                      </label>
                      <input
                        id="contact-email"
                        type="email"
                        value={form.email}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                        placeholder="you@domain.com"
                        aria-invalid={Boolean(errors.email)}
                        className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                      />
                      {errors.email && (
                        <p role="alert" className="mt-1 text-[12px] text-[#9A3A2E]">
                          {errors.email}
                        </p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="contact-phone" className="block text-[13px] font-medium text-[#12100E]">
                        Phone (Optional)
                      </label>
                      <input
                        id="contact-phone"
                        type="tel"
                        value={form.phone}
                        onChange={(e) => setForm({ ...form, phone: e.target.value })}
                        placeholder="+91 ..."
                        aria-invalid={Boolean(errors.phone)}
                        className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                      />
                      {errors.phone && (
                        <p role="alert" className="mt-1 text-[12px] text-[#9A3A2E]">
                          {errors.phone}
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <label htmlFor="contact-topic" className="block text-[13px] font-medium text-[#12100E]">
                      Topic of Inquiry
                    </label>
                    <select
                      id="contact-topic"
                      value={form.topic}
                      onChange={(e) =>
                        setForm({ ...form, topic: e.target.value as ContactEnquiryPayload["topic"] })
                      }
                      className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                    >
                      <option value="general">General Formulation Inquiry</option>
                      <option value="order">Order Request Assistance</option>
                      <option value="clinical">Clinical Trial Collaboration</option>
                      <option value="press">Press &amp; Editorial</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="contact-message" className="block text-[13px] font-medium text-[#12100E]">
                      Message *
                    </label>
                    <textarea
                      id="contact-message"
                      rows={5}
                      value={form.message}
                      onChange={(e) => setForm({ ...form, message: e.target.value })}
                      placeholder="How may our specialists assist you?"
                      aria-invalid={Boolean(errors.message)}
                      className="mt-1.5 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 py-2.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                    />
                    {errors.message && (
                      <p role="alert" className="mt-1 text-[12px] text-[#9A3A2E]">
                        {errors.message}
                      </p>
                    )}
                  </div>

                  {submitError && (
                    <p role="alert" className="border border-[#9A3A2E]/30 bg-[#9A3A2E]/8 p-3 text-[13px] text-[#9A3A2E]">
                      {submitError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="h-12 w-full bg-[#12100E] px-6 text-[13px] font-medium tracking-[0.04em] text-[#F6F1E7] transition-colors hover:bg-[#1B2A22] disabled:opacity-60"
                  >
                    {submitting ? "Sending Message..." : "Send Message"}
                  </button>
                </form>

                {resultInfo && (
                  <div
                    role="status"
                    className="mt-5 border border-[#1B2A22]/30 bg-[#1B2A22]/8 p-4 text-[13px] leading-[1.55] text-[#12100E]"
                  >
                    <strong className="block text-[#1B2A22] tabular-nums">
                      Message Reference: {resultInfo.refId}
                    </strong>
                    <span className="mt-1 block">{resultInfo.notice}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* FAQ Accordion */}
          <div className="mx-auto mt-20 max-w-3xl border-t border-[#12100E]/12 pt-14">
            <h2 className="text-center font-serif-display text-[32px] font-normal text-[#12100E]">
              Frequently Addressed Topics
            </h2>
            <div className="mt-8 divide-y divide-[#12100E]/12 border-y border-[#12100E]/12">
              {CONTACT_FAQS.map((faq, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={faq.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-4 py-4 text-left text-[15px] font-medium text-[#12100E]"
                    >
                      <span>{faq.q}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-[#8A6220] transition-transform duration-150 ${
                          isOpen ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {isOpen && (
                      <p className="pb-4 text-[14px] leading-[1.65] text-[#575046]">{faq.a}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
