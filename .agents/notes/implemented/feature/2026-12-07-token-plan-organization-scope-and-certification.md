# Agent Note: Token Plan organization scope and enterprise certification

Status: implemented

English | [中文](2026-12-07-token-plan-organization-scope-and-certification.zh.md)

## Problem

The Token Plan team catalog showed an account-scoped organization header ("所属组织 / 未选择组织") and an organization selector before the buyer knew what they were buying. The product rule is the opposite: the page prices plans without asking who pays, and the organization is resolved only when the purchase starts an order. An account with no organization must be routed into enterprise certification instead of being told it cannot buy.

The shared membership surface renders that header whenever it has an overview, and its purchase step asks the buyer to pick among organizations when more than one exists. Token Plan passed no enterprise certification callback, so the no-organization branch offered no path forward.

## Decision

Token Plan hides the shared team surface's organization header, organization selector, and `organization_scope_required` notice with selectors scoped under `[data-token-plan-catalog]`. It leaves the buy-first bind panel visible: a team subscription paid before this rule and still in the paid-but-unbound state has no other recovery path.

The team port reduces the caller's IAM memberships to one billing scope: the primary membership, else an owner/admin membership, else the first. The purchase flow therefore never renders a multi-organization picker. A caller with no membership reaches the purchase step with an empty list, and the shared surface calls `startEnterpriseCertification`.

The port's `switchOrganization` deliberately performs no IAM `organizationSelection` call. The organization is server-resolved from the verified credential, so a signed-in session is already scoped by its token; the old call only succeeded while a sign-in challenge was open and otherwise answered 400, which made an authenticated buyer see a login button. The order call is the check: an order the session's scope cannot serve fails with the server's own reason.

The page hosts `EnterpriseCertificationDialog`. An existing organization creates a `sdkwork-iam` certification controller over a host adapter on the generated IAM app SDK and renders `SdkworkIamPcEnterpriseCertification`. An account with no organization submits a `sdkwork-company` `joinApplications.create` application. Both clients use the injected `sdkworkTokenManager`. A completed certification or onboarding remounts the catalog so the next membership read sees the new organization.

The IAM adapter follows the generated SDK, not the H5/mini-program adapters: profiles are `items`, items are already unwrapped, request options are `{ signal }`, evidence is uploaded through `iam.enterpriseCertificationEvidence` with the required `organizationId` query, and every failure maps into `SdkworkEnterpriseCertificationError`.

## Alternatives considered

**Keep the organization header and selector.** This asks for a billing scope before the buyer has chosen a plan, and it contradicts the server-resolved tenant rule. Rejected.

**Build a standalone team purchase surface over `SdkworkTeamPlanCards`.** This would remove the picker entirely, but it also drops the seat directory, seat policy, subscription summary, bind step, and shared checkout modal, and duplicates the payment lifecycle. Rejected for this change; the shared surface still owns those account-facing features.

**Patch the shared membership package to hide the header.** The package is read-only from this repository. Rejected; the host hides the chrome with its own selector scope.

**Let the no-organization branch do nothing.** The purchase could not complete and the buyer had no explanation. Rejected; the dialog explains the requirement and offers both the IAM wizard and the company onboarding application.

## Consequences

- The page contains no organization picker; the purchase step is the only place that resolves the billing scope.
- A session whose scope cannot serve a team order now surfaces that order failure directly instead of a login demand, because the client never claims a scope it cannot prove.
- Company onboarding approval creating the IAM organization is a server-side dependency. The client submits the application and explains the review state; it cannot create the organization through the IAM app API.
- The certification dialog is host-owned and reusable; a later extraction to an independent client package needs only the dialog and its gateway moved.

## Related

- [Token Plan](../../../../packages/client/ui-sdkwork-token-plan/README.md)
- [SDKWork client credential wiring](../../../../AGENTS.md#sdkwork-client-credential-wiring-merge-stable-contract)
