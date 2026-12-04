/**
 * Loads the caller's own invitation by id through the team service
 * (`@/lib/team`, installed by the `team-settings` item) and renders one
 * of three states.
 *
 * `team.getUserInvitations()` wraps Better-Auth's
 * `/organization/list-user-invitations`, which returns pending
 * invitations only. An id missing from that list may never have
 * existed, belong to another account, or be already answered; nothing
 * tells them apart, so "Invitation unavailable" covers all three.
 * "Expired" is reachable: the endpoint filters on `status`, not
 * `expiresAt`, so this page compares the timestamp itself.
 *
 * It sits outside `(app)`: the shell's redirects — to `/login` without
 * a way back, to onboarding before anything else — would lose the
 * invitation. The layout sends a visitor without a session to sign in
 * and back here.
 */

import { getFormatter, getTranslations } from "next-intl/server";

import { isTeamServiceError, requireAuth } from "@intelligo-dev/auth";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { RoleBadge } from "@/components/team/role-badge";
import { InvitationActions } from "@/components/invitation/invitation-actions";
import { team } from "@/lib/team";

interface Props {
  params: Promise<{ id: string }>;
}

function StatusCard({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="flex min-h-96 items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent>
          <Alert variant="destructive">
            <AlertDescription>{description}</AlertDescription>
          </Alert>
        </CardContent>
      </Card>
    </div>
  );
}

export default async function AcceptInvitationPage({ params }: Props) {
  const t = await getTranslations("invitation-accept");
  const format = await getFormatter();
  await requireAuth();
  const { id } = await params;

  // An invitation is shown only to the verified owner of the address it
  // was sent to. Someone who signed up and has not followed their
  // verification link yet is told that, not shown an error page.
  const invitations = await team.getUserInvitations().catch((error) => {
    if (isTeamServiceError(error) && error.code === "email_not_verified") {
      return null;
    }
    throw error;
  });
  if (invitations === null) {
    return (
      <StatusCard
        title={t("unverified.title")}
        description={t("unverified.description")}
      />
    );
  }
  const invitation = invitations.find((inv) => inv.id === id);

  if (!invitation) {
    return (
      <StatusCard
        title={t("unavailable.title")}
        description={t("unavailable.description")}
      />
    );
  }

  const isExpired = new Date(invitation.expiresAt) < new Date();

  if (isExpired) {
    return (
      <StatusCard
        title={t("expired.title")}
        description={t("expired.description")}
      />
    );
  }

  // What the inviter says the member is to the workspace, when the
  // product's messages name it: `productFields.<field>.<value>` in this
  // namespace. Without such a message the membership role shows.
  const productLabel = Object.entries(invitation.productFields ?? {})
    .map(([field, value]) => `productFields.${field}.${value}`)
    .filter((key) => /^[\w.-]+$/.test(key) && t.has(key))
    .map((key) => t(key))[0];

  return (
    <div className="flex min-h-96 items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{t("card.title")}</CardTitle>
          <CardDescription>{t("card.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-4">
            <div>
              <p className="text-sm font-medium text-muted-foreground">
                {t("card.workspaceLabel")}
              </p>
              <p className="text-base font-semibold">
                {invitation.organizationName ?? t("card.workspaceFallback")}
              </p>
            </div>

            <div>
              <p className="text-sm font-medium text-muted-foreground">
                {t("card.invitedByLabel")}
              </p>
              <p className="text-base">
                {invitation.inviterName ??
                  invitation.inviterEmail ??
                  t("card.invitedByFallback")}
              </p>
              {invitation.inviterName && invitation.inviterEmail ? (
                <p className="text-sm text-muted-foreground">
                  {invitation.inviterEmail}
                </p>
              ) : null}
            </div>

            <div>
              <p className="text-sm font-medium text-muted-foreground">
                {t("card.roleLabel")}
              </p>
              <div className="mt-1">
                {productLabel ? (
                  <p className="text-base">{productLabel}</p>
                ) : (
                  <RoleBadge role={invitation.role} />
                )}
              </div>
            </div>

            <div>
              <p className="text-sm font-medium text-muted-foreground">
                {t("card.expiresLabel")}
              </p>
              <p className="text-base">
                {format.dateTime(new Date(invitation.expiresAt), {
                  dateStyle: "medium",
                })}
              </p>
            </div>
          </div>

          <InvitationActions invitationId={invitation.id} />
        </CardContent>
      </Card>
    </div>
  );
}
