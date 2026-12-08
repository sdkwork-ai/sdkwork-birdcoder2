/**
 * Enterprise certification gate for team-plan purchases.
 *
 * The Token Plan page never asks which organization pays. The team purchase
 * surface resolves that at checkout; when the account owns no organization it
 * calls the port's `startEnterpriseCertification`, and this dialog opens.
 *
 * The dialog owns two paths:
 * - an existing organization runs the `sdkwork-iam` PC certification wizard over
 *   a small gateway built on the generated IAM app SDK;
 * - an account with no organization submits an enterprise onboarding
 *   application through the `sdkwork-company` app SDK. Approval creates the
 *   organization; the buyer returns to the plan page afterwards.
 *
 * The dialog is host-owned: it receives the shared token manager and the team
 * port, never constructs a credential transport, and never edits the shared
 * membership surface.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import type { AuthTokenManager } from '@sdkwork/sdk-common'
import {
  createClient as createCompanyAppClient,
  type SdkworkCompanyAppClient,
} from '@sdkwork/company-app-sdk'
import {
  createClient as createIamAppClient,
  type SdkworkAppClient as IamAppClient,
} from '@sdkwork/iam-app-sdk'
import {
  SdkworkEnterpriseCertificationError,
  createSdkworkEnterpriseCertificationController,
  formatSdkworkEnterpriseCertificationMessage,
  type SdkworkEnterpriseCertificationController,
  type SdkworkEnterpriseCertificationErrorReason,
  type SdkworkEnterpriseCertificationGateway,
  type SdkworkEnterpriseCertificationProfile,
  type SdkworkEnterpriseCertificationRecord,
  type SdkworkEnterpriseCertificationState,
  type SdkworkEnterpriseCertificationSubmission,
  type SdkworkEnterpriseEvidenceDraft,
  type SdkworkEnterpriseEvidenceUploadInput,
} from '@sdkwork/iam-enterprise-certification-core'
import { SdkworkIamPcEnterpriseCertification } from '@sdkwork/iam-pc-enterprise-certification'
import type { SdkworkTeamSubscriptionPort } from '@sdkwork/membership-pc-subscription/catalog'
import type { TokenPlanKey } from './locales.ts'

/** Copy lookup the dialog's own chrome uses. */
type Translate = (key: TokenPlanKey) => string

/** Props of the host-owned enterprise certification dialog. */
export interface EnterpriseCertificationDialogProps {
  /** Whether the dialog is on screen. */
  open: boolean
  /** Gateway origin without the app-API suffix. */
  baseUrl: string
  /** Shared SDKWork credential transport. */
  tokenManager: AuthTokenManager
  /** Team port used to resolve the caller's organizations. */
  teamPort: SdkworkTeamSubscriptionPort
  /** Whether the account has an IAM session. */
  signedIn: boolean
  /** Page copy lookup. */
  t: Translate
  /** Opens the host sign-in surface. */
  onLoginRequired: () => void
  /** Closes the dialog without claiming completion. */
  onClose: () => void
  /** Called after a certification submission or an onboarding application. */
  onCompleted: () => void
}

/** The locale whose canonical certification copy the wizard should use. */
function certificationLocale(): string {
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')
    ? 'zh-CN'
    : 'en-US'
}

/** Renders the enterprise certification gate. */
export function EnterpriseCertificationDialog({
  open,
  baseUrl,
  tokenManager,
  teamPort,
  signedIn,
  t,
  onLoginRequired,
  onClose,
  onCompleted,
}: EnterpriseCertificationDialogProps) {
  const [organizationId, setOrganizationId] = useState<string | null | undefined>(undefined)
  const [companyClient, setCompanyClient] = useState<SdkworkCompanyAppClient | undefined>(undefined)
  const translateCertification = useCallback(
    (key: string, defaultValue?: string) => formatSdkworkEnterpriseCertificationMessage(
      certificationLocale(),
      key,
      defaultValue,
    ),
    [],
  )

  useEffect(() => {
    if (!open || !signedIn) {
      setOrganizationId(undefined)
      return undefined
    }
    let alive = true
    setOrganizationId(undefined)
    void teamPort.listOwnMemberships()
      .then((memberships) => {
        if (!alive) return
        const preferred = memberships.find(membership => membership.isPrimary)
          ?? memberships.find(membership => membership.role === 'owner' || membership.role === 'admin')
          ?? memberships[0]
        setOrganizationId(
          memberships.length === 0 ? null : (preferred.organizationId.trim() || null),
        )
      })
      .catch(() => {
        if (alive) setOrganizationId(null)
      })
    return () => { alive = false }
  }, [open, signedIn, teamPort])

  useEffect(() => {
    if (!open || !signedIn) return undefined
    setCompanyClient(createCompanyAppClient({
      authMode: 'dual-token',
      baseUrl,
      platform: 'pc',
      tokenManager,
    }))
    return undefined
  }, [baseUrl, open, signedIn, tokenManager])

  const iamClient = useMemo<IamAppClient | undefined>(() => {
    if (!open || !signedIn) return undefined
    return createIamAppClient({
      authMode: 'dual-token',
      baseUrl,
      platform: 'pc',
      tokenManager,
    })
  }, [baseUrl, open, signedIn, tokenManager])

  const controller = useMemo<SdkworkEnterpriseCertificationController | undefined>(() => {
    if (iamClient === undefined || organizationId === null || organizationId === undefined) return undefined
    return createSdkworkEnterpriseCertificationController({
      gateway: createIamEnterpriseCertificationGateway(iamClient),
      requestTimeoutMs: 20_000,
    })
  }, [iamClient, organizationId])

  const finish = useCallback(() => {
    onCompleted()
    onClose()
  }, [onClose, onCompleted])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4"
      data-enterprise-certification-dialog
    >
      <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl dark:bg-[#1f1f22]">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-950 dark:text-white">{t('enterprise.title')}</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500 dark:text-slate-400">
              {t('enterprise.description')}
            </p>
          </div>
          <button
            aria-label={t('enterprise.close')}
            className="rounded-full p-1 text-slate-500 transition-colors hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/10"
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        {!signedIn ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">{t('enterprise.loginRequired')}</p>
            <button
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white dark:bg-white dark:text-slate-900"
              onClick={onLoginRequired}
              type="button"
            >
              {t('enterprise.retry')}
            </button>
          </div>
        ) : organizationId === undefined ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('enterprise.loading')}</p>
        ) : organizationId !== null && controller !== undefined ? (
          <SdkworkIamPcEnterpriseCertification
            controller={controller}
            onClose={finish}
            onLoginRequired={onLoginRequired}
            organizationId={organizationId}
            translate={translateCertification}
          />
        ) : companyClient === undefined ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('enterprise.loading')}</p>
        ) : (
          <EnterpriseOnboardingForm
            client={companyClient}
            onCompleted={finish}
            onSubmitted={onCompleted}
            t={t}
          />
        )}
      </div>
    </div>
  )
}

/**
 * Company onboarding application for an account with no organization.
 *
 * The application is reviewed by the platform; approval creates the enterprise
 * organization and lets the buyer return to the plan page. This is the only
 * available client path because the IAM app API cannot create an organization.
 */
function EnterpriseOnboardingForm({
  client,
  onCompleted,
  onSubmitted,
  t,
}: {
  client: SdkworkCompanyAppClient
  onCompleted: () => void
  onSubmitted: () => void
  t: Translate
}) {
  const [companyName, setCompanyName] = useState('')
  const [industry, setIndustry] = useState('')
  const [contactName, setContactName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [industries, setIndustries] = useState<readonly string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void client.company.industries.list()
      .then((page) => {
        if (!alive) return
        setIndustries(page.items
          .map(item => (typeof item.title === 'string' ? item.title.trim() : ''))
          .filter(title => title.length > 0))
      })
      .catch(() => { if (alive) setIndustries([]) })
    return () => { alive = false }
  }, [client])

  const submit = useCallback(async () => {
    setError(null)
    if (companyName.trim() === '' || industry.trim() === '' || contactName.trim() === '' || contactPhone.trim() === '') {
      setError(t('enterprise.required'))
      return
    }
    const phone = contactPhone.replace(/[^\d+]/gu, '')
    if (!/^\+\d{6,15}$/u.test(phone)) {
      setError(t('enterprise.invalidPhone'))
      return
    }
    setSubmitting(true)
    try {
      await client.company.joinApplications.create({
        companyName: companyName.trim(),
        contactName: contactName.trim(),
        contactPhone: phone,
        industry: industry.trim(),
      })
      setSubmitted(true)
      onSubmitted()
    } catch (submitError) {
      setError(submitError instanceof Error && submitError.message.trim() !== ''
        ? submitError.message
        : t('enterprise.failed'))
    } finally {
      setSubmitting(false)
    }
  }, [client, companyName, contactName, contactPhone, industry, onSubmitted, t])

  if (submitted) {
    return (
      <div className="space-y-4">
        <h3 className="text-base font-semibold text-slate-950 dark:text-white">{t('enterprise.submittedTitle')}</h3>
        <p className="text-sm leading-6 text-slate-600 dark:text-slate-300">{t('enterprise.submittedDescription')}</p>
        <button
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white dark:bg-white dark:text-slate-900"
          onClick={onCompleted}
          type="button"
        >
          {t('enterprise.done')}
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-base font-semibold text-slate-950 dark:text-white">{t('enterprise.onboardingTitle')}</h3>
        <p className="mt-1 text-sm leading-6 text-slate-500 dark:text-slate-400">{t('enterprise.onboardingDescription')}</p>
      </div>
      <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">
        {t('enterprise.companyName')}
        <input
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-white/15 dark:bg-[#252525] dark:text-white"
          onChange={(event) => { setCompanyName(event.target.value) }}
          value={companyName}
        />
      </label>
      <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">
        {t('enterprise.industry')}
        {industries.length === 0 ? (
          <input
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-white/15 dark:bg-[#252525] dark:text-white"
            onChange={(event) => { setIndustry(event.target.value) }}
            placeholder={t('enterprise.industryPlaceholder')}
            value={industry}
          />
        ) : (
          <select
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-white/15 dark:bg-[#252525] dark:text-white"
            onChange={(event) => { setIndustry(event.target.value) }}
            value={industry}
          >
            <option value="">{t('enterprise.industryPlaceholder')}</option>
            {industries.map(title => <option key={title} value={title}>{title}</option>)}
          </select>
        )}
      </label>
      <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">
        {t('enterprise.contactName')}
        <input
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-white/15 dark:bg-[#252525] dark:text-white"
          onChange={(event) => { setContactName(event.target.value) }}
          value={contactName}
        />
      </label>
      <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">
        {t('enterprise.contactPhone')}
        <input
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-white/15 dark:bg-[#252525] dark:text-white"
          onChange={(event) => { setContactPhone(event.target.value) }}
          placeholder={t('enterprise.contactPhonePlaceholder')}
          value={contactPhone}
        />
      </label>
      {error === null ? null : <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{error}</p>}
      <button
        className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 dark:bg-white dark:text-slate-900"
        disabled={submitting}
        onClick={() => { void submit() }}
        type="button"
      >
        {submitting ? t('enterprise.submitting') : t('enterprise.submit')}
      </button>
    </div>
  )
}

/** Evidence body the IAM app API accepts. */
function toEvidenceBody(input: SdkworkEnterpriseEvidenceUploadInput): Record<string, unknown> {
  return {
    contentBase64: input.contentBase64,
    contentType: input.contentType,
    evidenceKind: input.evidenceKind,
    fileName: input.fileName,
    organizationId: input.organizationId,
  }
}

/** Wire body of one certification submission. */
function toSubmissionBody(submission: SdkworkEnterpriseCertificationSubmission): Record<string, unknown> {
  return {
    entityType: submission.entityType,
    jurisdiction: submission.jurisdiction,
    legalName: submission.legalName,
    licenseEvidenceId: submission.licenseEvidenceId,
    representatives: submission.representatives.map(representative => ({ ...representative })),
    subjectId: submission.subjectId,
    subjectIdType: submission.subjectIdType,
    supportingEvidenceIds: [...submission.supportingEvidenceIds],
    verificationMethod: submission.verificationMethod,
    ...(submission.registrationCountry === undefined ? {} : { registrationCountry: submission.registrationCountry }),
    ...(submission.taxId === undefined ? {} : { taxId: submission.taxId }),
    ...(submission.tradingName === undefined ? {} : { tradingName: submission.tradingName }),
    ...(submission.registeredAddress === undefined ? {} : { registeredAddress: submission.registeredAddress }),
  }
}

/** Reads a non-empty string from one wire record. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** Reads a finite number from one wire record. */
function finiteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

/** Reads one object from an unknown wire value. */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/** Reads a string array, dropping non-string members. */
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

/** Picks one member of a closed string set. */
function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : fallback
}

/** Closed enums the certification profile and state carry. */
const JURISDICTIONS = ['CN', 'OVERSEAS'] as const
const ENTITY_TYPES = [
  'enterprise_legal_person', 'individual_business', 'branch', 'company', 'llp', 'partnership', 'sole_trader', 'non_profit',
] as const
const SUBJECT_ID_TYPES = ['unified_social_credit_code', 'registration_number'] as const
const EVIDENCE_KINDS = [
  'business_license', 'certificate_of_incorporation', 'authorization_letter', 'legal_representative_id', 'other',
] as const
const MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const
const REPRESENTATIVE_ROLES = ['legal_representative', 'business_administrator'] as const
const VERIFICATION_METHODS = ['manual', 'vendor'] as const
const VERIFICATION_STATUSES = ['unverified', 'pending', 'verified', 'rejected', 'expired', 'revoked'] as const

/** Normalizes one profile item from the IAM page. */
function normalizeProfile(raw: Record<string, unknown>): SdkworkEnterpriseCertificationProfile | undefined {
  const jurisdiction = pick(raw.jurisdiction, JURISDICTIONS, 'CN')
  const entityTypes = strings(raw.entityTypes)
    .map(value => pick(value, ENTITY_TYPES, 'enterprise_legal_person'))
  const subjectIdTypes = strings(raw.subjectIdTypes)
    .map(value => pick(value, SUBJECT_ID_TYPES, 'unified_social_credit_code'))
  if (entityTypes.length === 0 || subjectIdTypes.length === 0) return undefined
  const fields = recordOf(raw.fields) ?? {}
  return {
    acceptedEvidenceMimeTypes: strings(raw.acceptedEvidenceMimeTypes)
      .map(value => pick(value, MIME_TYPES, 'application/pdf')),
    entityTypes,
    evidenceKinds: strings(raw.evidenceKinds).map(value => pick(value, EVIDENCE_KINDS, 'other')),
    fields: {
      email: fields.email === true,
      legalRepresentativeIdNumber: fields.legalRepresentativeIdNumber === true,
      legalRepresentativeIdType: fields.legalRepresentativeIdType === true,
      phone: fields.phone === true,
      registeredAddress: fields.registeredAddress === true,
      registrationCountry: fields.registrationCountry === true,
      taxId: fields.taxId === true,
      tradingName: fields.tradingName === true,
    },
    jurisdiction,
    maxEvidenceBytes: finiteNumber(raw.maxEvidenceBytes) ?? 5 * 1024 * 1024,
    maxSupportingEvidence: finiteNumber(raw.maxSupportingEvidence) ?? 8,
    primaryEvidenceKind: pick(raw.primaryEvidenceKind, EVIDENCE_KINDS, jurisdiction === 'CN' ? 'business_license' : 'certificate_of_incorporation'),
    requiredRepresentativeRoles: strings(raw.requiredRepresentativeRoles)
      .map(value => pick(value, REPRESENTATIVE_ROLES, 'legal_representative')),
    subjectIdTypes,
    verificationMethod: pick(raw.verificationMethod, VERIFICATION_METHODS, 'manual'),
  }
}

/** Normalizes the stored certification record. */
function normalizeRecord(raw: Record<string, unknown>): SdkworkEnterpriseCertificationRecord {
  const jurisdiction = pick(raw.jurisdiction, JURISDICTIONS, 'CN')
  return {
    canResubmit: raw.canResubmit === true,
    certificationId: text(raw.certificationId) ?? '',
    entityType: pick(raw.entityType, ENTITY_TYPES, 'enterprise_legal_person'),
    jurisdiction,
    legalName: text(raw.legalName) ?? '',
    licenseEvidenceId: text(raw.licenseEvidenceId) ?? null,
    registeredAddress: text(raw.registeredAddress) ?? null,
    registrationCountry: text(raw.registrationCountry) ?? null,
    rejectionReason: text(raw.rejectionReason) ?? null,
    representatives: Array.isArray(raw.representatives)
      ? raw.representatives.map((entry) => {
        const record = recordOf(entry) ?? {}
        return {
          email: text(record.email) ?? null,
          fullName: text(record.fullName) ?? '',
          idDocumentCountry: text(record.idDocumentCountry) ?? null,
          idDocumentNumberMasked: text(record.idDocumentNumberMasked) ?? null,
          idDocumentType: text(record.idDocumentType) ?? null,
          phone: text(record.phone) ?? '',
          phoneCountryCode: text(record.phoneCountryCode) ?? null,
          representativeId: text(record.representativeId) ?? '',
          role: pick(record.role, REPRESENTATIVE_ROLES, 'legal_representative'),
          attestedAt: text(record.attestedAt) ?? null,
        }
      })
      : [],
    status: pick(raw.status, VERIFICATION_STATUSES, 'unverified'),
    subjectId: text(raw.subjectId) ?? '',
    subjectIdType: pick(raw.subjectIdType, SUBJECT_ID_TYPES, 'unified_social_credit_code'),
    submittedAt: text(raw.submittedAt) ?? null,
    supportingEvidenceIds: strings(raw.supportingEvidenceIds),
    tradingName: text(raw.tradingName) ?? null,
    validUntil: text(raw.validUntil) ?? null,
    verificationMethod: pick(raw.verificationMethod, VERIFICATION_METHODS, 'manual'),
    decidedAt: text(raw.decidedAt) ?? null,
  }
}

/** Normalizes the certification state the read endpoint returns. */
function normalizeState(organizationId: string, raw: Record<string, unknown>): SdkworkEnterpriseCertificationState {
  const status = pick(raw.verificationStatus, VERIFICATION_STATUSES, 'unverified')
  const certification = recordOf(raw.certification)
  return {
    canResubmit: raw.canResubmit === true || status === 'rejected' || status === 'expired',
    canSubmit: raw.canSubmit === true || status === 'unverified' || status === 'rejected' || status === 'expired',
    certification: certification === undefined ? null : normalizeRecord(certification),
    organizationId: text(raw.organizationId) ?? organizationId,
    requiredActions: strings(raw.requiredActions),
    verificationStatus: status,
  }
}

/** Normalizes one uploaded evidence item. */
function normalizeEvidence(
  raw: unknown,
  input: SdkworkEnterpriseEvidenceUploadInput,
): SdkworkEnterpriseEvidenceDraft {
  const root = recordOf(raw) ?? {}
  const item = recordOf(root.item) ?? recordOf(root.data) ?? root
  const evidenceId = text(item.evidenceId)
  if (evidenceId === undefined) {
    throw new SdkworkEnterpriseCertificationError('evidence_upload_failed', 'The evidence upload returned no id.')
  }
  return {
    byteSize: finiteNumber(item.byteSize) ?? Math.ceil(input.contentBase64.length * 3 / 4),
    evidenceId,
    evidenceKind: pick(item.evidenceKind, EVIDENCE_KINDS, input.evidenceKind),
    fileName: text(item.fileName) ?? input.fileName,
    mimeType: pick(item.mimeType, MIME_TYPES, input.contentType),
  }
}

/** Maps one SDK failure onto the closed certification vocabulary. */
function toCertificationError(error: unknown): SdkworkEnterpriseCertificationError {
  if (error instanceof SdkworkEnterpriseCertificationError) return error
  const candidate = recordOf(error) ?? {}
  const problem = recordOf(candidate.problem)
  const status = finiteNumber(candidate.status) ?? finiteNumber(problem?.status)
  const detail = text(problem?.detail) ?? text(candidate.detail) ?? text(candidate.message) ?? ''
  const reason: SdkworkEnterpriseCertificationErrorReason =
    status === 401
      ? 'unauthenticated'
      : status === 403
        ? 'forbidden'
        : status === 404
          ? 'not_found'
          : status === 409
            ? conflictReason(detail)
            : status === 422
              ? 'invalid'
              : status === 503
                ? 'unavailable'
                : error instanceof Error && error.name === 'AbortError'
                  ? 'aborted'
                  : 'unknown'
  return new SdkworkEnterpriseCertificationError(reason, detail, {
    ...(status === undefined ? {} : { httpStatus: status }),
  })
}

/** Classifies a 409 by the backend's detail sentence. */
function conflictReason(detail: string): SdkworkEnterpriseCertificationErrorReason {
  if (detail.includes('registration identifier')) return 'duplicate_subject'
  if (detail.includes('already certified')) return 'already_verified'
  if (detail.includes('after a rejection or an expiry')) return 'not_resubmittable'
  return 'already_pending'
}

/** Builds the IAM certification gateway over the generated app client. */
function createIamEnterpriseCertificationGateway(client: IamAppClient): SdkworkEnterpriseCertificationGateway {
  const options = (signal?: AbortSignal) => (signal === undefined ? undefined : { signal })
  return {
    async listProfiles(signal) {
      try {
        const page = await client.iam.enterpriseCertificationProfiles.list(undefined, options(signal))
        return page.items
          .map(recordOf)
          .filter((item): item is Record<string, unknown> => item !== undefined)
          .map(normalizeProfile)
          .filter((profile): profile is SdkworkEnterpriseCertificationProfile => profile !== undefined)
      } catch (error) {
        throw toCertificationError(error)
      }
    },

    async resubmit(submission, signal) {
      try {
        await client.iam.organizations.enterpriseCertification.resubmissions.create(
          submission.organizationId,
          toSubmissionBody(submission),
          options(signal),
        )
      } catch (error) {
        throw toCertificationError(error)
      }
    },

    async retrieveState(organizationId, signal) {
      try {
        const raw = await client.iam.organizations.enterpriseCertification.retrieve(
          organizationId,
          options(signal),
        )
        return normalizeState(organizationId, raw)
      } catch (error) {
        throw toCertificationError(error)
      }
    },

    async submit(submission, signal) {
      try {
        await client.iam.organizations.enterpriseCertification.create(
          submission.organizationId,
          toSubmissionBody(submission),
          options(signal),
        )
      } catch (error) {
        throw toCertificationError(error)
      }
    },

    async uploadEvidence(input, signal) {
      try {
        const query = new URLSearchParams({ organizationId: input.organizationId }).toString()
        const raw = await client.http.request<Record<string, unknown>>(
          `/app/v3/api/iam/enterprise_certifications/evidence?${query}`,
          {
            body: toEvidenceBody(input),
            contentType: 'application/json',
            method: 'POST',
            sdkworkUnwrapKind: 'item',
            ...(signal === undefined ? {} : { signal }),
          },
        )
        return normalizeEvidence(raw, input)
      } catch (error) {
        throw toCertificationError(error)
      }
    },
  }
}
