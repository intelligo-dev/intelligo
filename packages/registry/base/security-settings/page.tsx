/**
 * The account's own security: change the password, set two-step
 * sign-in up, and see and end the sessions the account is signed in from. No workspace or role gating:
 * these belong to the user, not to any one workspace.
 */

import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  PageHeader,
  PageHeaderContent,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/ui/page-header";
import { ChangePasswordForm } from "@/components/security/change-password-form";
import { SessionList } from "@/components/security/session-list";
import { TwoFactorSettings } from "@/components/security/two-factor-settings";
import { accountSecurity } from "@/lib/account-security";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("security-settings");
  return { title: t("page.title") };
}

export default async function SecuritySettingsPage() {
  const t = await getTranslations("security-settings");
  const format = await getFormatter();
  const [sessions, twoFactorEnabled] = await Promise.all([
    accountSecurity.listSessions(),
    accountSecurity.twoFactorEnabled(),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader>
        <PageHeaderContent>
          <PageHeaderTitle level={2}>{t("page.title")}</PageHeaderTitle>
          <PageHeaderDescription>{t("page.description")}</PageHeaderDescription>
        </PageHeaderContent>
      </PageHeader>

      <Card>
        <CardHeader>
          <CardTitle>{t("password.title")}</CardTitle>
          <CardDescription>{t("password.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("twoFactor.title")}</CardTitle>
          <CardDescription>{t("twoFactor.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <TwoFactorSettings enabled={twoFactorEnabled} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("sessions.title")}</CardTitle>
          <CardDescription>{t("sessions.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SessionList
            sessions={sessions.map((session) => ({
              id: session.id,
              current: session.current,
              // Written here, once: see `SessionListItem`.
              lastActive: format.relativeTime(session.lastActiveAt),
              signedIn: format.dateTime(session.createdAt, {
                dateStyle: "medium",
              }),
              ipAddress: session.ipAddress,
              userAgent: session.userAgent,
            }))}
          />
        </CardContent>
      </Card>
    </div>
  );
}
