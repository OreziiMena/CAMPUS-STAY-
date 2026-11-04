"use client";

import React, { useState, useEffect } from "react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import SearchableSelect from "@/components/SearchableSelect";
import { NIGERIAN_UNIVERSITIES } from "@/lib/universities";
import { NIGERIAN_BANKS } from "@/lib/banks";
import {
  submitAmbassadorApplication,
  getAmbassadorStatus,
  resolveAmbassadorBankAccount,
  saveAmbassadorBankDetails,
  sendAmbassadorBankOTP,
} from "@/app/actions/ambassador";
import { getCurrentUser } from "@/app/actions/auth";
import styles from "./ambassador.module.css";

const ACADEMIC_LEVELS = [
  { code: "100L", name: "100 Level" },
  { code: "200L", name: "200 Level" },
  { code: "300L", name: "300 Level" },
  { code: "400L", name: "400 Level" },
  { code: "500L", name: "500 Level" },
  { code: "Postgraduate", name: "Postgraduate" },
];

export default function AmbassadorPage() {
  const [activeTab, setActiveTab] = useState<"apply" | "status">("apply");
  
  // Application Form State
  const [formData, setFormData] = useState({
    fullName: "",
    email: "",
    phone: "",
    university: "FUPRE",
    department: "",
    level: "200L",
    socialHandle: "",
    pitch: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<any>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [existingApp, setExistingApp] = useState<any>(null);

  // Status Lookup State
  const [statusQuery, setStatusQuery] = useState("");
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [statusResult, setStatusResult] = useState<any>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Bank Account & Payout Setup State
  const [bankCode, setBankCode] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");
  const [isResolvingBank, setIsResolvingBank] = useState(false);
  const [isSavingBank, setIsSavingBank] = useState(false);
  const [bankError, setBankError] = useState<string | null>(null);
  const [bankSuccess, setBankSuccess] = useState<string | null>(null);
  const [isEditingBank, setIsEditingBank] = useState(false);
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [bankOtpCode, setBankOtpCode] = useState("");
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [maskedOtpEmail, setMaskedOtpEmail] = useState("");
  const [otpModalError, setOtpModalError] = useState<string | null>(null);

  useEffect(() => {
    const initUser = async () => {
      try {
        const user = await getCurrentUser();
        if (user) {
          setFormData((prev) => ({
            ...prev,
            fullName: user.name || prev.fullName,
            email: user.email || prev.email,
            phone: user.phone || prev.phone,
            university: user.studentProfile?.university || prev.university,
          }));

          // Check if this student already has an active ambassador record
          if (user.email) {
            const statusCheck = await getAmbassadorStatus(user.email);
            if (statusCheck.success && statusCheck.application) {
              setExistingApp(statusCheck.application);
            }
          }
        }
      } catch (err) {
        console.warn("Could not load user profile for ambassador prefill:", err);
      }
    };
    initUser();
  }, []);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
    setSubmitError(null);
  };

  const handleApplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setSubmitResult(null);

    // Client-side validations
    if (!formData.fullName.trim()) {
      setSubmitError("Please provide your full name.");
      return;
    }
    if (!formData.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
      setSubmitError("Please provide a valid email address.");
      return;
    }
    if (!formData.phone.trim() || formData.phone.trim().length < 10) {
      setSubmitError("Please provide a valid phone number (at least 10 digits).");
      return;
    }
    if (!formData.university) {
      setSubmitError("Please select your university / higher institution.");
      return;
    }
    if (!formData.department.trim()) {
      setSubmitError("Please provide your department / faculty.");
      return;
    }
    if (!formData.pitch.trim() || formData.pitch.trim().length < 20) {
      setSubmitError("Please provide at least 20 characters explaining why you would make an exceptional campus ambassador.");
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await submitAmbassadorApplication(formData);
      if (res.success) {
        setSubmitResult(res);
        if (res.referralCode) {
          setExistingApp({
            referralCode: res.referralCode,
            status: res.status || "PENDING",
            fullName: formData.fullName,
            university: formData.university,
          });
        }
      } else {
        setSubmitError(res.error || "Failed to submit application.");
      }
    } catch (err: any) {
      setSubmitError(err.message || "An unexpected error occurred. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStatusCheck = async (e?: React.FormEvent, directCode?: string) => {
    if (e) e.preventDefault();
    const query = (directCode || statusQuery).trim();
    if (!query) return;

    setIsCheckingStatus(true);
    setStatusError(null);
    setStatusResult(null);

    try {
      const res = await getAmbassadorStatus(query);
      if (res.success && res.application) {
        setStatusResult(res.application);
        if (res.application.bankCode || (res.application.bankName && res.application.accountNumber)) {
          setBankCode(res.application.bankCode || "");
          setBankName(res.application.bankName || "");
          setAccountNumber(res.application.isOwner ? (res.application.accountNumber || "") : "");
          setAccountName(res.application.accountName || "");
          setIsEditingBank(false);
        } else {
          setBankCode("");
          setBankName("");
          setAccountNumber("");
          setAccountName("");
          setIsEditingBank(true);
        }
      } else {
        setStatusError(res.error || "No ambassador found with this email or code.");
      }
    } catch (err: any) {
      setStatusError(err.message || "Could not check status.");
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const handleBankChange = (code: string) => {
    setBankCode(code);
    const found = NIGERIAN_BANKS.find((b) => b.code === code);
    setBankName(found ? found.name : "");
    setBankError(null);
    setBankSuccess(null);
    if (accountNumber.trim().length === 10 && code) {
      triggerResolveBank(accountNumber.trim(), code);
    } else {
      setAccountName("");
    }
  };

  const handleAccountNumberChange = (val: string) => {
    const cleaned = val.replace(/\D/g, "").slice(0, 10);
    setAccountNumber(cleaned);
    setBankError(null);
    setBankSuccess(null);
    if (cleaned.length === 10 && bankCode) {
      triggerResolveBank(cleaned, bankCode);
    } else {
      setAccountName("");
    }
  };

  const triggerResolveBank = async (num: string, bCode: string) => {
    setIsResolvingBank(true);
    setBankError(null);
    setAccountName("");
    try {
      const res = await resolveAmbassadorBankAccount(num, bCode);
      if (res.success && res.accountName) {
        setAccountName(res.accountName);
      } else {
        setBankError(res.error || "Could not verify account name. Please check details.");
      }
    } catch (err: any) {
      setBankError(err.message || "Failed to verify account.");
    } finally {
      setIsResolvingBank(false);
    }
  };

  const handleSaveBank = async (overrideOtp?: string) => {
    if (!statusResult?.id && !statusResult?.referralCode) return;
    if (!bankCode) {
      setBankError("Please select your bank.");
      return;
    }
    if (accountNumber.length !== 10) {
      setBankError("Account number must be exactly 10 digits.");
      return;
    }
    if (!accountName) {
      setBankError("Please wait for account name resolution or verify your details.");
      return;
    }

    setIsSavingBank(true);
    setBankError(null);
    setOtpModalError(null);
    setBankSuccess(null);

    const otp = overrideOtp !== undefined ? overrideOtp : (showOtpModal ? bankOtpCode : undefined);

    try {
      const res = await saveAmbassadorBankDetails({
        identifier: statusResult.referralCode || statusResult.email,
        bankCode,
        bankName,
        accountNumber,
        accountName,
        otpCode: otp,
      });

      if (res.success) {
        setBankSuccess("Bank details verified & saved successfully!");
        setIsEditingBank(false);
        setShowOtpModal(false);
        setBankOtpCode("");
        setStatusResult((prev: any) => ({
          ...prev,
          bankCode,
          bankName,
          accountNumber,
          accountName,
        }));
      } else if ((res as any).requiresOtp) {
        if ((res as any).maskedEmail) {
          setMaskedOtpEmail((res as any).maskedEmail);
        }
        setShowOtpModal(true);
        if (otp) {
          setOtpModalError(res.error || "Invalid verification code.");
        } else {
          await triggerSendOtp();
        }
      } else {
        if (showOtpModal) {
          setOtpModalError(res.error || "Failed to save bank details.");
        } else {
          setBankError(res.error || "Failed to save bank details.");
        }
      }
    } catch (err: any) {
      if (showOtpModal) {
        setOtpModalError(err.message || "An unexpected error occurred while saving.");
      } else {
        setBankError(err.message || "An unexpected error occurred while saving.");
      }
    } finally {
      setIsSavingBank(false);
    }
  };

  const triggerSendOtp = async () => {
    if (!statusResult) return;
    setIsSendingOtp(true);
    setOtpModalError(null);
    try {
      const res = await sendAmbassadorBankOTP(statusResult.referralCode || statusResult.email);
      if (res.success) {
        if (res.maskedEmail) setMaskedOtpEmail(res.maskedEmail);
      } else {
        setOtpModalError(res.error || "Could not dispatch OTP code. Please try again.");
      }
    } catch (err: any) {
      setOtpModalError(err.message || "Failed to dispatch verification code.");
    } finally {
      setIsSendingOtp(false);
    }
  };

  const copyReferralCode = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 3000);
  };

  const copyReferralLink = (code: string) => {
    const link = `https://campustent.com/auth/student-signup?ref=${code}`;
    navigator.clipboard.writeText(link);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 3000);
  };

  const getWhatsAppShareUrl = (code: string) => {
    const text = `Hey! Check out Campus Tent to find verified hostels, book student accommodations, and connect with trusted roommates on campus. Use my referral link or code (${code}) when signing up:\nhttps://campustent.com/auth/student-signup?ref=${code}`;
    return `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
  };

  return (
    <div className={styles.ambassadorPage}>
      <Navbar />

      {/* Hero Section */}
      <section className={styles.heroSection}>
        <div className={styles.heroContent}>
          <div className={styles.heroBadge}>
            <i className="fas fa-bullhorn"></i> Campus Tent Ambassador Program
          </div>
          <h1 className={styles.heroTitle}>
            Lead on Your Campus. <span>Earn Lucrative Rewards.</span>
          </h1>
          <p className={styles.heroSubtitle}>
            Help fellow students discover verified, secure off-campus accommodation and roommates while unlocking commissions, leadership certificates, and exclusive perks.
          </p>

          <div className={styles.heroStats}>
            <div className={styles.heroStatItem}>
              <div className={styles.heroStatValue}>₦1,000</div>
              <div className={styles.heroStatLabel}>Per Booking Referral</div>
            </div>
            <div className={styles.heroStatItem}>
              <div className={styles.heroStatValue}>100%</div>
              <div className={styles.heroStatLabel}>Flexible & Remote</div>
            </div>
            <div className={styles.heroStatItem}>
              <div className={styles.heroStatValue}>Official</div>
              <div className={styles.heroStatLabel}>Leadership Certificate</div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Interactive Section */}
      <main className={styles.mainContainer}>
        {/* Tab Switcher */}
        <div className={styles.tabSwitcher}>
          <button
            type="button"
            className={`${styles.tabBtn} ${activeTab === "apply" ? styles.tabBtnActive : ""}`}
            onClick={() => setActiveTab("apply")}
          >
            <i className="fas fa-paper-plane"></i> Apply for Program
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${activeTab === "status" ? styles.tabBtnActive : ""}`}
            onClick={() => {
              setActiveTab("status");
              if (existingApp?.referralCode && !statusResult) {
                setStatusQuery(existingApp.referralCode);
                handleStatusCheck(undefined, existingApp.referralCode);
              }
            }}
          >
            <i className="fas fa-search"></i> Check My Referral Code
          </button>
        </div>

        {/* Perks Grid (Shown on Apply tab only so Status tab content is visible immediately without scrolling) */}
        {activeTab === "apply" && (
          <div className={styles.perksGrid}>
            <div className={styles.perkCard}>
              <div className={styles.perkIcon}>
                <i className="fas fa-wallet"></i>
              </div>
              <h4 className={styles.perkTitle}>Direct Cash Payouts</h4>
              <p className={styles.perkDesc}>
                Earn direct bank payouts for every student who books an inspection tour or reserves accommodation with your referral code.
              </p>
            </div>

            <div className={styles.perkCard}>
              <div className={styles.perkIcon}>
                <i className="fas fa-certificate"></i>
              </div>
              <h4 className={styles.perkTitle}>Executive Certificate</h4>
              <p className={styles.perkDesc}>
                Receive an official Certificate of Leadership & Community Management endorsed by Campus Tent to boost your CV and LinkedIn.
              </p>
            </div>

            <div className={styles.perkCard}>
              <div className={styles.perkIcon}>
                <i className="fas fa-gift"></i>
              </div>
              <h4 className={styles.perkTitle}>Merchandise & Swag</h4>
              <p className={styles.perkDesc}>
                Get branded Campus Tent merchandise and priority VIP access to university orientation campaigns.
              </p>
            </div>

            <div className={styles.perkCard}>
              <div className={styles.perkIcon}>
                <i className="fas fa-shield-alt"></i>
              </div>
              <h4 className={styles.perkTitle}>Safety & Advocacy</h4>
              <p className={styles.perkDesc}>
                Protect your peers from hostel scammers by guiding them to 100% verified, inspected student residences.
              </p>
            </div>
          </div>
        )}

        {/* TAB 1: APPLICATION FORM */}
        {activeTab === "apply" && (
          <div className={styles.formCard}>
            <div className={styles.formHeader}>
              <h3>Campus Ambassador Application</h3>
              <p>Fill out the application below. Approvals are typically processed within 48 hours.</p>
            </div>

            {/* Existing Application Banner for Logged-In User */}
            {existingApp && !submitResult && (
              <div className={styles.existingNoticeBanner}>
                <div className={styles.existingNoticeLeft}>
                  <i className="fas fa-info-circle"></i>
                  <div className={styles.existingNoticeText}>
                    You already have an ambassador record with code: <strong>{existingApp.referralCode}</strong> ({existingApp.status}).
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.existingNoticeBtn}
                  onClick={() => {
                    setActiveTab("status");
                    setStatusQuery(existingApp.referralCode);
                    handleStatusCheck(undefined, existingApp.referralCode);
                  }}
                >
                  View Referral Stats
                </button>
              </div>
            )}

            {submitError && (
              <div className={`${styles.alertBox} ${styles.alertError}`}>
                <i className="fas fa-exclamation-circle"></i>
                <span>{submitError}</span>
              </div>
            )}

            {submitResult ? (
              <div className={styles.successCard}>
                <i className={`fas fa-check-circle ${styles.successIcon}`}></i>
                <h3 className={styles.successTitle}>
                  Application Received!
                </h3>
                <p className={styles.successDesc}>
                  {submitResult.message}
                </p>

                {/* 24-48 Hour Review Notice Banner */}
                <div className={styles.noticeBanner}>
                  <i className={`fas fa-envelope-open-text ${styles.noticeIcon}`}></i>
                  <div>
                    <h5 className={styles.noticeTitle}>Check Your Email (24 - 48 Hours)</h5>
                    <p className={styles.noticeText}>
                      We have sent your confirmation details to <strong>{formData.email}</strong>. Our team is reviewing your profile and will send your official onboarding approval within <strong>24 to 48 hours</strong>.
                    </p>
                  </div>
                </div>

                {/* Referral Code Box */}
                <div className={styles.referralCodeBox}>
                  <div>
                    <div className={styles.codeLabel}>Your Unique Referral Code</div>
                    <div className={styles.referralCodeText}>{submitResult.referralCode}</div>
                  </div>
                </div>

                {/* Action Buttons Row */}
                <div className={styles.actionsRow}>
                  <button
                    type="button"
                    className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
                    onClick={() => copyReferralCode(submitResult.referralCode)}
                  >
                    <i className={copiedCode ? "fas fa-check" : "far fa-copy"}></i>
                    {copiedCode ? "Code Copied!" : "Copy Code"}
                  </button>

                  <button
                    type="button"
                    className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
                    onClick={() => copyReferralLink(submitResult.referralCode)}
                  >
                    <i className={copiedLink ? "fas fa-check" : "fas fa-link"}></i>
                    {copiedLink ? "Link Copied!" : "Copy Signup Link"}
                  </button>

                  <a
                    href={getWhatsAppShareUrl(submitResult.referralCode)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${styles.actionBtn} ${styles.actionBtnWhatsapp}`}
                  >
                    <i className="fab fa-whatsapp"></i> Share on WhatsApp
                  </a>
                </div>

                {/* Instructions on How to Use Referral Code */}
                <div className={styles.instructionsBox}>
                  <h4 className={styles.instructionsTitle}>
                    <i className="fas fa-lightbulb"></i> How to Use Your Referral Code & Earn
                  </h4>
                  <ol className={styles.instructionsList}>
                    <li>
                      <strong>Share Your Code / Link:</strong> Send your referral link or code (<code>{submitResult.referralCode}</code>) to course mates, hostel groups, and newly admitted students.
                    </li>
                    <li>
                      <strong>Automatic Signup Linking:</strong> When students register on Campus Tent using your link or code, they are permanently assigned to your ambassador profile.
                    </li>
                    <li>
                      <strong>Earn ₦1,000 per Referral:</strong> Receive direct commission payouts when your referred students book property inspections or lease accommodations.
                    </li>
                    <li>
                      <strong>Track Live Earnings:</strong> Switch to the <em>"Check My Referral Code"</em> tab at any time to monitor your real-time signups and cash balance.
                    </li>
                  </ol>
                </div>

                <div className={styles.resetBtnWrapper}>
                  <button
                    type="button"
                    className={styles.resetBtn}
                    onClick={() => {
                      setSubmitResult(null);
                      setFormData({
                        fullName: "",
                        email: "",
                        phone: "",
                        university: "FUPRE",
                        department: "",
                        level: "200L",
                        socialHandle: "",
                        pitch: "",
                      });
                    }}
                  >
                    Submit Another Application
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleApplySubmit} className={styles.formGrid}>
                <div>
                  <label className={styles.label}>Full Name *</label>
                  <input
                    type="text"
                    name="fullName"
                    required
                    value={formData.fullName}
                    onChange={handleInputChange}
                    placeholder="Full Name"
                    className={styles.input}
                  />
                </div>

                <div>
                  <label className={styles.label}>Email Address *</label>
                  <input
                    type="email"
                    name="email"
                    required
                    value={formData.email}
                    onChange={handleInputChange}
                    placeholder="Email address"
                    className={styles.input}
                  />
                </div>

                <div>
                  <label className={styles.label}>WhatsApp / Phone Number *</label>
                  <input
                    type="tel"
                    name="phone"
                    required
                    value={formData.phone}
                    onChange={handleInputChange}
                    placeholder="Phone number e.g. 08012345678"
                    className={styles.input}
                  />
                </div>

                <div>
                  <label className={styles.label}>University / Higher Institution *</label>
                  <SearchableSelect
                    options={NIGERIAN_UNIVERSITIES}
                    value={formData.university}
                    onChange={(val) => setFormData({ ...formData, university: val })}
                    placeholder="Select your institution..."
                  />
                </div>

                <div>
                  <label className={styles.label}>Department / Faculty *</label>
                  <input
                    type="text"
                    name="department"
                    required
                    value={formData.department}
                    onChange={handleInputChange}
                    placeholder="Department / Faculty"
                    className={styles.input}
                  />
                </div>

                <div>
                  <label className={styles.label}>Academic Level *</label>
                  <SearchableSelect
                    options={ACADEMIC_LEVELS}
                    value={formData.level}
                    onChange={(val) => setFormData({ ...formData, level: val })}
                    placeholder="Select academic level..."
                    showSearch={false}
                  />
                </div>

                <div className={styles.formGroupFull}>
                  <label className={styles.label}>Social Media Handle (Instagram, Twitter or TikTok) - Optional</label>
                  <input
                    type="text"
                    name="socialHandle"
                    value={formData.socialHandle}
                    onChange={handleInputChange}
                    placeholder="e.g. @username"
                    className={styles.input}
                  />
                </div>

                <div className={styles.formGroupFull}>
                  <label className={styles.label}>
                    Why would you make an exceptional Campus Ambassador? *
                  </label>
                  <textarea
                    rows={4}
                    name="pitch"
                    required
                    value={formData.pitch}
                    onChange={handleInputChange}
                    placeholder="Describe your campus involvement, leadership experience, or motivation (at least 20 characters)..."
                    className={styles.textarea}
                  />
                </div>

                <div className={`${styles.formGroupFull} ${styles.submitBtnWrapper}`}>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className={styles.submitBtn}
                  >
                    {isSubmitting ? (
                      <>
                        <i className="fas fa-spinner fa-spin"></i> Submitting Application...
                      </>
                    ) : (
                      <>
                        <i className="fas fa-paper-plane"></i> Submit Ambassador Application
                      </>
                    )}
                  </button>
                  <p className={styles.reviewNote}>
                    <i className="fas fa-clock"></i> Note: Reviews & confirmation emails are dispatched within 24 to 48 hours.
                  </p>
                </div>
              </form>
            )}
          </div>
        )}

        {/* TAB 2: REFERRAL CODE & STATUS LOOKUP */}
        {activeTab === "status" && (
          <div className={styles.statusCheckCard}>
            <div className={styles.formHeader}>
              <h3>Check Ambassador Status & Code</h3>
              <p>Enter your registered email address or referral code to check your statistics and earnings.</p>
            </div>

            <form onSubmit={handleStatusCheck} className={styles.statusForm}>
              <input
                type="text"
                required
                value={statusQuery}
                onChange={(e) => {
                  setStatusQuery(e.target.value);
                  setStatusError(null);
                }}
                placeholder="Enter registered email or referral code (e.g. CT-EMEN-924)"
                className={`${styles.input} ${styles.statusInput}`}
              />
              <button
                type="submit"
                disabled={isCheckingStatus}
                className={`${styles.submitBtn} ${styles.statusBtn}`}
              >
                {isCheckingStatus ? (
                  <>
                    <i className="fas fa-spinner fa-spin"></i> Checking...
                  </>
                ) : (
                  <>
                    <i className="fas fa-search"></i> Check Status
                  </>
                )}
              </button>
            </form>

            {statusError && (
              <div className={`${styles.alertBox} ${styles.alertError} ${styles.statusAlert}`}>
                <i className="fas fa-exclamation-circle"></i>
                <span>{statusError}</span>
              </div>
            )}

            {statusResult && (
              <div className={styles.statusResultBox}>
                <div className={styles.statusCardHeader}>
                  <div>
                    <h4 className={styles.statusCardTitle}>
                      {statusResult.fullName}
                    </h4>
                    <p className={styles.statusCardSub}>
                      {statusResult.university} &bull; Applied on {new Date(statusResult.createdAt).toLocaleDateString()}
                    </p>
                  </div>

                  {/* Status Badge */}
                  <div>
                    {statusResult.status === "APPROVED" && (
                      <span className={styles.statusBadgeApproved}>
                        <i className={`fas fa-check-circle ${styles.statusBadgeIcon}`}></i> Active Ambassador
                      </span>
                    )}
                    {statusResult.status === "PENDING" && (
                      <span className={styles.statusBadgePending}>
                        <i className={`fas fa-clock ${styles.statusBadgeIcon}`}></i> Under Review (24 - 48h)
                      </span>
                    )}
                    {statusResult.status === "REJECTED" && (
                      <span className={styles.statusBadgeRejected}>
                        <i className={`fas fa-times-circle ${styles.statusBadgeIcon}`}></i> Application Declined
                      </span>
                    )}
                  </div>
                </div>

                {/* Stat details */}
                <div className={styles.statusGrid}>
                  <div className={styles.statusStatCard}>
                    <div className={styles.statusStatLabel}>Referral Code</div>
                    <div className={styles.statusStatValue}>
                      {statusResult.referralCode}
                    </div>
                  </div>

                  <div className={styles.statusStatCard}>
                    <div className={styles.statusStatLabel}>Referred Students</div>
                    <div className={styles.statusStatValue}>
                      {statusResult.referralCount}
                    </div>
                  </div>

                  <div className={styles.statusStatCard}>
                    <div className={styles.statusStatLabel}>Total Commissions</div>
                    <div className={styles.statusStatEarnings}>
                      ₦{statusResult.earnings.toLocaleString()}
                    </div>
                  </div>
                </div>

                {/* Quick Share Section */}
                <div className={styles.statusShareSection}>
                  <p className={styles.statusShareText}>
                    <i className="fas fa-share-alt"></i> Share your referral link:
                  </p>
                  <div className={styles.actionsRow}>
                    <button
                      type="button"
                      className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
                      onClick={() => copyReferralLink(statusResult.referralCode)}
                    >
                      <i className={copiedLink ? "fas fa-check" : "fas fa-link"}></i>
                      {copiedLink ? "Link Copied!" : "Copy Signup Link"}
                    </button>
                    <a
                      href={getWhatsAppShareUrl(statusResult.referralCode)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${styles.actionBtn} ${styles.actionBtnWhatsapp}`}
                    >
                      <i className="fab fa-whatsapp"></i> Share on WhatsApp
                    </a>
                  </div>
                </div>

                {/* Bank Account Payout Setup */}
                <div className={styles.bankCard}>
                  <div className={styles.bankCardHeader}>
                    <div>
                      <h4 className={styles.bankCardTitle}>
                        <i className="fas fa-university"></i> Bank Account for Payouts
                      </h4>
                      <p className={styles.bankCardSub}>
                        Add your Nigerian bank details to receive referral commission payouts directly to your account.
                      </p>
                    </div>
                    {(statusResult.bankCode || statusResult.bankName) && !isEditingBank && (
                      <button
                        type="button"
                        className={styles.editBankBtn}
                        onClick={() => {
                          setIsEditingBank(true);
                          if (!statusResult.isOwner) {
                            setAccountNumber("");
                            setAccountName("");
                          }
                        }}
                      >
                        <i className="fas fa-edit"></i> Edit Details
                      </button>
                    )}
                  </div>

                  {(statusResult.bankCode || statusResult.bankName) && !isEditingBank ? (
                    <div className={styles.bankConfiguredBox}>
                      <div className={styles.bankDetailsRow}>
                        <div className={styles.bankDetailItem}>
                          <span className={styles.bankDetailLabel}>Bank</span>
                          <span className={styles.bankDetailValue}>{statusResult.bankName}</span>
                        </div>
                        <div className={styles.bankDetailItem}>
                          <span className={styles.bankDetailLabel}>Account Number</span>
                          <span className={styles.bankDetailValue}>
                            &bull;&bull;&bull;&bull; {statusResult.accountNumber?.slice(-4) || statusResult.accountNumber}
                          </span>
                        </div>
                        <div className={styles.bankDetailItem}>
                          <span className={styles.bankDetailLabel}>Account Name</span>
                          <span className={styles.bankDetailValue}>{statusResult.accountName || statusResult.fullName}</span>
                        </div>
                        <div className={styles.bankDetailItem}>
                          <span className={styles.bankDetailLabel}>Verification</span>
                          <span className={styles.bankVerifiedBadge}>
                            <i className="fas fa-check-circle"></i> Verified for Direct Payout
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className={styles.bankForm}>
                      {!statusResult.isOwner && (
                        <div style={{
                          padding: "10px 14px",
                          background: "#f0fdf4",
                          border: "1px solid #bbf7d0",
                          borderRadius: "8px",
                          marginBottom: "16px",
                          fontSize: "0.82rem",
                          color: "#166534",
                          display: "flex",
                          alignItems: "center",
                          gap: "8px"
                        }}>
                          <i className="fas fa-shield-alt" style={{ color: "#16a34a" }}></i>
                          <span>
                            Security note: Saving new bank details will require a 6-digit verification code sent to your registered email ({statusResult.email}).
                          </span>
                        </div>
                      )}
                      <div className={styles.bankFormGrid}>
                        <div>
                          <label className={styles.label}>Select Bank *</label>
                          <SearchableSelect
                            options={NIGERIAN_BANKS}
                            value={bankCode}
                            onChange={handleBankChange}
                            placeholder="Choose your bank..."
                          />
                        </div>

                        <div>
                          <label className={styles.label}>10-Digit NUBAN Account Number *</label>
                          <div className={styles.accountInputWrapper}>
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={10}
                              placeholder="e.g. 0123456789"
                              value={accountNumber}
                              onChange={(e) => handleAccountNumberChange(e.target.value)}
                              className={styles.input}
                            />
                            {isResolvingBank && (
                              <div className={styles.resolvingSpinner}>
                                <i className="fas fa-spinner fa-spin"></i>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Resolved Account Name */}
                      {accountName && (
                        <div className={styles.resolvedNameBox}>
                          <i className="fas fa-user-check"></i>
                          <span>
                            Account Name: <strong>{accountName}</strong>
                          </span>
                        </div>
                      )}

                      {bankError && (
                        <div className={`${styles.alertBox} ${styles.alertError}`}>
                          <i className="fas fa-exclamation-circle"></i>
                          <span>{bankError}</span>
                        </div>
                      )}

                      {bankSuccess && (
                        <div className={`${styles.alertBox} ${styles.alertSuccess}`}>
                          <i className="fas fa-check-circle"></i>
                          <span>{bankSuccess}</span>
                        </div>
                      )}

                      <div className={styles.bankActionsRow}>
                        <button
                          type="button"
                          disabled={isSavingBank || isResolvingBank || !accountName || accountNumber.length !== 10}
                          onClick={() => handleSaveBank()}
                          className={styles.saveBankBtn}
                        >
                          {isSavingBank ? (
                            <>
                              <i className="fas fa-spinner fa-spin"></i> Saving...
                            </>
                          ) : (
                            <>
                              <i className="fas fa-shield-alt"></i> Save & Verify Bank Account
                            </>
                          )}
                        </button>
                        {(statusResult.bankCode || statusResult.bankName) && (
                          <button
                            type="button"
                            className={styles.cancelBankBtn}
                            onClick={() => {
                              setIsEditingBank(false);
                              setBankCode(statusResult.bankCode || "");
                              setBankName(statusResult.bankName || "");
                              setAccountNumber(statusResult.isOwner ? (statusResult.accountNumber || "") : "");
                              setAccountName(statusResult.accountName || "");
                              setBankError(null);
                            }}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Payout History & Transaction Log */}
                <div className={styles.payoutCard}>
                  <div className={styles.payoutCardHeader}>
                    <div>
                      <h4 className={styles.payoutCardTitle}>
                        <i className="fas fa-history"></i> Payout History & Disbursements
                      </h4>
                      <p className={styles.payoutCardSub}>
                        Track all completed and processed referral commission payments.
                      </p>
                    </div>
                  </div>

                  {statusResult.payouts && statusResult.payouts.length > 0 ? (
                    <div className={styles.payoutTableWrapper}>
                      <table className={styles.payoutTable}>
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Amount</th>
                            <th>Destination</th>
                            <th>Reference</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {statusResult.payouts.map((payout: any) => (
                            <tr key={payout.id}>
                              <td className={styles.payoutDateCell}>
                                {new Date(payout.disbursedAt || payout.createdAt).toLocaleDateString("en-NG", {
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric",
                                })}
                              </td>
                              <td className={styles.payoutAmountCell}>
                                ₦{payout.amount.toLocaleString()}
                              </td>
                              <td>
                                <div>{payout.bankName}</div>
                                <div style={{ fontSize: "0.75rem", color: "#64748b" }}>
                                  &bull;&bull;&bull;&bull; {payout.accountNumber?.slice(-4) || payout.accountNumber} ({payout.accountName})
                                </div>
                              </td>
                              <td>
                                <span className={styles.payoutRefBadge}>
                                  {payout.reference}
                                </span>
                              </td>
                              <td>
                                <span className={styles.payoutStatusSuccess}>
                                  <i className="fas fa-check-circle"></i> {payout.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className={styles.payoutEmptyBox}>
                      <div className={styles.payoutEmptyIcon}>
                        <i className="fas fa-receipt"></i>
                      </div>
                      <div className={styles.payoutEmptyTitle}>No Payouts Yet</div>
                      <p className={styles.payoutEmptyText}>
                        As soon as your referral commission payouts are disbursed by our finance team, the transaction records and Paystack transfer references will appear here.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <Footer />

      {/* Payout Bank Security OTP Modal */}
      {showOtpModal && (
        <div className={styles.modalOverlay} role="dialog" aria-modal="true">
          <div className={styles.modalCard}>
            <div className={styles.modalIcon}>
              <i className="fas fa-shield-alt"></i>
            </div>
            <h3 className={styles.modalTitle}>Confirm Bank Update</h3>
            <p className={styles.modalSub}>
              To protect your commissions, we sent a 6-digit security code to{" "}
              <strong>{maskedOtpEmail || "your registered email"}</strong>.
            </p>

            {otpModalError && (
              <div className={`${styles.alertBox} ${styles.alertError}`} style={{ marginBottom: "16px" }}>
                <i className="fas fa-exclamation-circle"></i>
                <span>{otpModalError}</span>
              </div>
            )}

            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              placeholder="000000"
              value={bankOtpCode}
              onChange={(e) => setBankOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className={styles.otpInput}
              autoFocus
            />

            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.cancelBankBtn}
                onClick={() => {
                  setShowOtpModal(false);
                  setBankOtpCode("");
                  setOtpModalError(null);
                }}
                disabled={isSavingBank}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.saveBankBtn}
                disabled={bankOtpCode.length !== 6 || isSavingBank}
                onClick={() => handleSaveBank(bankOtpCode)}
              >
                {isSavingBank ? (
                  <>
                    <i className="fas fa-spinner fa-spin"></i> Verifying...
                  </>
                ) : (
                  <>
                    <i className="fas fa-check"></i> Verify & Save
                  </>
                )}
              </button>
            </div>

            <button
              type="button"
              className={styles.resendBtn}
              disabled={isSendingOtp}
              onClick={triggerSendOtp}
            >
              {isSendingOtp ? "Resending code..." : "Resend Security Code"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

