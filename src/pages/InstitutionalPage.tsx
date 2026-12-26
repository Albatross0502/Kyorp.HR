import React, { useState } from "react";
import { useApp } from "../context/AppContext";
import { INSTITUTIONAL_CATALOGUES } from "../data/content";
import { ApiError } from "../services/apiClient";
import { enquiryService } from "../services/enquiryService";
import type { InstitutionalEnquiryPayload } from "../types";
import { validateInstitutionalForm } from "../utils/validators";

type InstFormState = {
  organisationName: string;
  organisationType: InstitutionalEnquiryPayload["organisationType"];
  contactPerson: string;
  email: string;
  phone: string;
  monthlyVolume: string;
  requirements: string;
};

const INITIAL_STATE: InstFormState = {
  organisationName: "",
  organisationType: "hospitality",
  contactPerson: "",
  email: "",
  phone: "",
  monthlyVolume: "",
  requirements: "",
};

export const InstitutionalPage: React.FC = () => {
  const { showToast } = useApp();
  const [form, setForm] = useState<InstFormState>(INITIAL_STATE);
  const [errors, setErrors] = useState<Partial<Record<keyof InstFormState, string>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [resultInfo, setResultInfo] = useState<{ refId: string; notice: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setResultInfo(null);

    const validation = validateInstitutionalForm({
      organisationName: form.organisationName,
      contactPerson: form.contactPerson,
      email: form.email,
      phone: form.phone,
      requirements: form.requirements,
    });

    if (!validation.valid) {
      setErrors(validation.errors);
      showToast("Please review the highlighted fields before submitting.");
      return;
    }

    setErrors({});
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await enquiryService.submitInstitutional(form);
      setResultInfo({ refId: res.data.referenceId, notice: res.notice });
      setForm(INITIAL_STATE);
      showToast(`Enquiry ${res.data.referenceId} saved.`);
    } catch (err) {
      if (err instanceof ApiError) {
        if (Object.keys(err.fieldErrors).length > 0) {
          setErrors(err.fieldErrors as Partial<Record<keyof InstFormState, string>>);
        }
        setSubmitError(err.message);
        showToast(err.message);
      } else {
        setSubmitError("Unable to submit enquiry right now. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <section className="border-b border-[#F6F1E7]/12 bg-[#121D17] py-14 text-[#F6F1E7] lg:py-20">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <p className="text-[12px] font-medium tracking-[0.1em] text-[#DFC38D]">
            B2B &amp; Enterprise Portfolio
          </p>
          <h1 className="mt-2 font-serif-display text-[clamp(2.25rem,4.4vw,3.5rem)] font-normal text-[#F6F1E7]">
            Institutional Care &amp; Hospitality
          </h1>
          <p className="mt-3 max-w-2xl text-[16px] leading-[1.7] text-[#F6F1E7]/82">
            Supplying India’s premier luxury hospitality chains, healthcare networks, wellness
            businesses, distributors, private-label partners, and corporate campuses with clean
            formulations.
          </p>
        </div>
      </section>

      <section className="py-12 lg:py-20">
        <div className="mx-auto grid max-w-[1320px] grid-cols-1 gap-12 px-4 sm:px-6 lg:grid-cols-12 lg:px-10">
          {/* Catalogues */}
          <div className="space-y-12 lg:col-span-7">
            {INSTITUTIONAL_CATALOGUES.map((cat) => (
              <div key={cat.code}>
                <p className="text-[12px] font-medium tracking-[0.08em] text-[#8A6220]">
                  {cat.code}
                </p>
                <h2 className="mt-1.5 font-serif-display text-[30px] font-normal text-[#12100E]">
                  {cat.title}
                </h2>
                <p className="mt-2 text-[15px] text-[#575046]">{cat.desc}</p>
                <ul className="mt-5 divide-y divide-[#12100E]/12 border-y border-[#12100E]/12">
                  {cat.items.map((item) => (
                    <li key={item.label} className="py-3.5 text-[14px] leading-[1.6] text-[#575046]">
                      <strong className="font-medium text-[#12100E]">{item.label}:</strong>{" "}
                      {item.detail}
                    </li>
                  ))}
                </ul>
              </div>
            ))}

            <div className="border border-[#12100E]/12 bg-[#EDE5D4] p-7">
              <p className="text-[12px] font-medium tracking-[0.08em] text-[#8A6220]">
                16D Specification
              </p>
              <h3 className="mt-1.5 font-serif-display text-[24px] font-medium text-[#12100E]">
                Standard Pack Formats
              </h3>
              <p className="mt-2 text-[14px] leading-[1.65] text-[#575046]">
                Available in 20–30 ml guest amenities, 50–100 ml personal-use bottles, 300–500 ml
                wall-mounted tamper-proof locking brackets, and 5L commercial eco-refill bladders.
              </p>
            </div>
          </div>

          {/* Enquiry Form */}
          <div className="lg:col-span-5">
            <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6 sm:p-8 lg:sticky lg:top-24">
              <h2 className="font-serif-display text-[26px] font-medium text-[#12100E]">
                Institutional Supply Request
              </h2>
              <p className="mt-1.5 text-[13px] leading-[1.55] text-[#575046]">
                Submit a structured B2B enquiry directly to KYORP&apos;s institutional desk. Our
                team reviews every request via the Operations Console.
              </p>

              <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
                <div>
                  <label htmlFor="inst-org" className="block text-[13px] font-medium text-[#12100E]">
                    Organisation Name *
                  </label>
                  <input
                    id="inst-org"
                    type="text"
                    value={form.organisationName}
                    onChange={(e) => setForm({ ...form, organisationName: e.target.value })}
                    placeholder="e.g. Hospitality Group, Hospital Network"
                    aria-invalid={Boolean(errors.organisationName)}
                    className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                  />
                  {errors.organisationName && (
                    <p role="alert" className="mt-1 text-[12px] text-[#9A3A2E]">
                      {errors.organisationName}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="inst-type" className="block text-[13px] font-medium text-[#12100E]">
                    Organisation Type *
                  </label>
                  <select
                    id="inst-type"
                    value={form.organisationType}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        organisationType: e.target.value as InstitutionalEnquiryPayload["organisationType"],
                      })
                    }
                    className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                  >
                    <option value="hospitality">Luxury Hospitality &amp; Resorts</option>
                    <option value="healthcare">Hospital / Healthcare Network</option>
                    <option value="corporate">Corporate Office / Campus</option>
                    <option value="distributor">Distributor / Wholesale Buyer</option>
                    <option value="private_label">Private-Label Enquiry</option>
                    <option value="export">International Export Partner</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="inst-person" className="block text-[13px] font-medium text-[#12100E]">
                    Contact Person &amp; Title *
                  </label>
                  <input
                    id="inst-person"
                    type="text"
                    value={form.contactPerson}
                    onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                    placeholder="Full Name"
                    aria-invalid={Boolean(errors.contactPerson)}
                    className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                  />
                  {errors.contactPerson && (
                    <p role="alert" className="mt-1 text-[12px] text-[#9A3A2E]">
                      {errors.contactPerson}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="inst-email" className="block text-[13px] font-medium text-[#12100E]">
                      Official Email *
                    </label>
                    <input
                      id="inst-email"
                      type="email"
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      placeholder="name@organisation.com"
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
                    <label htmlFor="inst-phone" className="block text-[13px] font-medium text-[#12100E]">
                      Phone (Optional)
                    </label>
                    <input
                      id="inst-phone"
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
                  <label htmlFor="inst-volume" className="block text-[13px] font-medium text-[#12100E]">
                    Estimated Monthly Volume (Optional)
                  </label>
                  <input
                    id="inst-volume"
                    type="text"
                    value={form.monthlyVolume}
                    onChange={(e) => setForm({ ...form, monthlyVolume: e.target.value })}
                    placeholder="e.g. 5,000 units / 500 liters"
                    className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="inst-req" className="block text-[13px] font-medium text-[#12100E]">
                    Requirements *
                  </label>
                  <textarea
                    id="inst-req"
                    rows={4}
                    value={form.requirements}
                    onChange={(e) => setForm({ ...form, requirements: e.target.value })}
                    placeholder="Detail requested items, pack formats, or private-label inquiries..."
                    aria-invalid={Boolean(errors.requirements)}
                    className="mt-1.5 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 py-2.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                  />
                  {errors.requirements && (
                    <p role="alert" className="mt-1 text-[12px] text-[#9A3A2E]">
                      {errors.requirements}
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
                  {submitting ? "Submitting Enquiry..." : "Submit Institutional Enquiry"}
                </button>
              </form>

              {resultInfo && (
                <div
                  role="status"
                  className="mt-5 border border-[#1B2A22]/30 bg-[#1B2A22]/8 p-4 text-[13px] leading-[1.55] text-[#12100E]"
                >
                  <strong className="block text-[#1B2A22] tabular-nums">
                    Enquiry Reference: {resultInfo.refId}
                  </strong>
                  <span className="mt-1 block">{resultInfo.notice}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
