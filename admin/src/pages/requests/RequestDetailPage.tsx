import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { useToast } from "../../components/Toast";
import { usePageTitle } from "../../hooks/usePageTitle";
import { ApiError } from "../../lib/api";
import { genericMessage } from "../../lib/formErrors";
import { formatDateTime } from "../../lib/format";
import {
  approveRequest,
  getRequest,
  invalidateRequests,
  rejectRequest,
  requestKeys,
  type AccountRequestOut,
} from "./api";
import { RejectRequestDialog } from "./RejectRequestDialog";
import { RequestStatusBadge } from "./RequestStatus";

const ALREADY_HANDLED = "This request was already handled. Reload to see the result.";
const CHECK_THEN_DECIDE = "Check the details, then accept or reject this request.";

// No "?", "&" or "=" either (IN-03): they would add a CC, subject or body to the mailto: draft.
const SAFE_EMAIL = /^[^\s<>"'`?&=]+@[^\s<>"'`?&=]+$/;

/** A `tel:` address from the digits the retailer typed (and a leading +), so nothing else can ride in the link. */
function telHref(phone: string): string | null {
  const cleaned = phone.replace(/[^\d+]/g, "");
  return /\d/.test(cleaned) ? `tel:${cleaned}` : null;
}

function Card({ title, className, children }: { title: string; className: string; children: ReactNode }) {
  return (
    <section className={`card order-card ${className}`}>
      <h2 className="order-card-title">{title}</h2>
      {children}
    </section>
  );
}

const PRIVACY_NOT_RECORDED = "Not recorded. This request was sent before consent was saved.";

/** The consent the retailer gave (D-20). An old request has none: say so, never a guessed date. */
function privacyLine(request: AccountRequestOut): string {
  if (!request.privacy_accepted_at || !request.privacy_notice_version) return PRIVACY_NOT_RECORDED;
  return `Accepted on ${formatDateTime(request.privacy_accepted_at)} (version ${request.privacy_notice_version})`;
}

function RequestCard({ request }: { request: AccountRequestOut }) {
  const tel = telHref(request.phone);
  const rows: Array<[string, ReactNode, boolean]> = [
    ["Username", request.username, false],
    ["Business name", request.business_name, false],
    ["Contact person", request.contact_name, false],
    ["Mobile number", tel ? <a href={tel}>{request.phone}</a> : request.phone, false],
    [
      "E-mail",
      SAFE_EMAIL.test(request.email) ? <a href={`mailto:${request.email}`}>{request.email}</a> : request.email,
      false,
    ],
    ["GSTIN", request.gstin?.trim() ? request.gstin : "Not GST registered", false],
    ["Address", request.address, true],
    ["State", request.state, false],
    ["Requested", formatDateTime(request.requested_at), false],
    ["Privacy notice", privacyLine(request), false],
  ];
  return (
    <Card title="Request" className="order-delivery">
      <dl className="order-facts">
        {rows.map(([label, value, lines]) => (
          <div key={label}>
            <dt className="text-small text-muted">{label}</dt>
            <dd className={lines ? "order-wrap order-lines" : "order-wrap"}>{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** "Accepted by owner on 9 Dec 2026, 4:30 pm." and the same for Rejected; the parts the server did not send are left out. */
function decisionLine(word: "Accepted" | "Rejected", request: AccountRequestOut): string {
  const by = request.decided_by_username ? ` by ${request.decided_by_username}` : "";
  const on = request.decided_at ? ` on ${formatDateTime(request.decided_at)}` : "";
  return `${word}${by}${on}.`;
}

type Asking = "accept" | "reject" | null;

function RequestDetail({
  request,
  onReload,
}: {
  request: AccountRequestOut;
  onReload: () => Promise<{ isError: boolean }>;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState<Asking>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // A new key each time the reject dialog is asked for, so the reason field starts empty.
  const [rejectKey, setRejectKey] = useState(0);
  const [dialogError, setDialogError] = useState<string | null>(null);
  // Someone else decided first: the buttons stay off until the page is reloaded (T-03-56).
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);

  const business = request.business_name;
  const pending = request.status === "pending";

  function closeDialog() {
    setDialogOpen(false);
  }

  /** The shared way a failed decision is shown. */
  function onDecisionError(error: unknown) {
    if (error instanceof ApiError && error.status === 409 && error.code === "not_pending") {
      closeDialog();
      setConflict(true);
      return;
    }
    if (error instanceof ApiError && error.status === 404) {
      // The request is gone: close, and the reload shows the not found message.
      closeDialog();
      void invalidateRequests(queryClient, request.id);
      return;
    }
    setDialogError(genericMessage(error));
  }

  const accept = useMutation({
    mutationFn: () => approveRequest(request.id),
    onSuccess: (result) => {
      queryClient.setQueryData(requestKeys.one(request.id), result.request);
      closeDialog();
      toast.success(
        result.email_queued
          ? `Request accepted. ${business} can log in now and has been e-mailed.`
          : `Request accepted. E-mail is not set up yet, so tell ${business} yourself that they can log in.`,
      );
      void invalidateRequests(queryClient, request.id);
    },
    onError: onDecisionError,
  });

  const reject = useMutation({
    mutationFn: (reason: string) => rejectRequest(request.id, reason),
    onSuccess: (saved) => {
      queryClient.setQueryData(requestKeys.one(request.id), saved);
      closeDialog();
      toast.success(`Request rejected. ${business} will see your reason in the app.`);
      void invalidateRequests(queryClient, request.id);
    },
    onError: onDecisionError,
  });

  function ask(kind: Exclude<Asking, null>) {
    setDialogError(null);
    accept.reset();
    reject.reset();
    if (kind === "reject") setRejectKey((key) => key + 1);
    setAsking(kind);
    setDialogOpen(true);
  }

  async function reload() {
    setReloading(true);
    try {
      const result = await onReload();
      if (!result.isError) setConflict(false);
    } finally {
      setReloading(false);
    }
  }

  return (
    <div className="page-content">
      <div className="page-header">
        <h1 className="order-title">
          <span className="order-wrap">{business}</span>
          <RequestStatusBadge status={request.status} />
        </h1>
        <div className="page-header-action">
          <Link to="/requests" className="button button-text">
            Back to requests
          </Link>
        </div>
      </div>

      <div className="order-layout">
        <div className="order-main">
          {pending && (request.possible_duplicates ?? []).length > 0 ? (
            <Callout tone="warning" role="note">
              <p className="text-strong">Check before accepting: these details are already in use.</p>
              <ul>
                {request.possible_duplicates.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p className="text-small">It may be a second branch of the same shop, or a repeat request.</p>
            </Callout>
          ) : null}
          <RequestCard request={request} />
        </div>
        <div className="order-side">
          <Card title="Decision" className="order-status">
            {conflict ? (
              <Callout tone="danger" role="alert">
                <p>{ALREADY_HANDLED}</p>
                <div className="callout-actions">
                  <Button
                    variant="secondary"
                    pending={reloading}
                    pendingLabel="Reloading…"
                    onClick={() => void reload()}
                  >
                    Reload request
                  </Button>
                </div>
              </Callout>
            ) : null}
            {pending ? (
              <>
                <p>{CHECK_THEN_DECIDE}</p>
                <div className="order-actions">
                  <Button disabled={conflict} onClick={() => ask("accept")}>
                    Accept request
                  </Button>
                  <Button variant="destructive-outline" disabled={conflict} onClick={() => ask("reject")}>
                    Reject request
                  </Button>
                </div>
              </>
            ) : request.status === "approved" ? (
              <>
                <p className="order-wrap">{decisionLine("Accepted", request)}</p>
                <p className="text-small text-muted order-wrap">{request.username} can log in.</p>
              </>
            ) : (
              <>
                <p className="order-wrap">{decisionLine("Rejected", request)}</p>
                {request.reject_reason?.trim() ? (
                  <blockquote className="request-reason order-wrap order-lines">
                    <span className="text-small text-muted">Reason shown to the retailer: </span>
                    {request.reject_reason}
                  </blockquote>
                ) : null}
              </>
            )}
          </Card>
        </div>
      </div>

      {asking === "accept" ? (
        <ConfirmDialog
          open={dialogOpen}
          pending={accept.isPending}
          pendingLabel="Accepting…"
          title={`Accept ${business}?`}
          body={
            <>
              <p>
                {request.username} will be able to log in straight away. We will e-mail {request.email} to
                tell them.
              </p>
              {dialogError ? (
                <Callout tone="danger" role="alert">
                  {dialogError}
                </Callout>
              ) : null}
            </>
          }
          confirmLabel="Accept request"
          cancelLabel="Keep request pending"
          onConfirm={() => accept.mutate()}
          onDismiss={closeDialog}
        />
      ) : null}
      {asking === "reject" ? (
        <RejectRequestDialog
          key={rejectKey}
          open={dialogOpen}
          business={business}
          pending={reject.isPending}
          error={dialogError}
          onSubmit={(reason) => {
            setDialogError(null);
            reject.mutate(reason);
          }}
          onDismiss={closeDialog}
        />
      ) : null}
    </div>
  );
}

function RequestSkeleton() {
  return (
    <div className="page-content" aria-busy="true">
      <div className="page-header">
        <h1>Request</h1>
      </div>
      <div className="order-layout">
        <div className="order-main">
          <div className="card order-card order-delivery">
            <Skeleton width="30%" />
            <Skeleton />
            <Skeleton />
            <Skeleton width="60%" />
          </div>
        </div>
        <div className="order-side">
          <div className="card order-card order-status">
            <Skeleton width="40%" />
            <Skeleton />
          </div>
        </div>
      </div>
    </div>
  );
}

export function RequestDetailPage() {
  const { requestId = "" } = useParams();
  const query = useQuery({
    queryKey: requestKeys.one(requestId),
    queryFn: () => getRequest(requestId),
    refetchOnWindowFocus: false,
  });
  usePageTitle(query.data?.business_name ?? "Request");

  if (query.isPending) return <RequestSkeleton />;
  if (query.isError || !query.data) {
    if (query.error instanceof ApiError && query.error.status === 404) {
      return (
        <div className="page-content">
          <div className="state-box" role="alert">
            <h2>That request no longer exists. Go back to the list.</h2>
            <div className="state-actions">
              <Link to="/requests" className="button button-secondary">
                Back to requests
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="page-content">
        <ErrorState things="this request" onRetry={() => void query.refetch()} />
      </div>
    );
  }
  return <RequestDetail request={query.data} onReload={() => query.refetch()} />;
}
