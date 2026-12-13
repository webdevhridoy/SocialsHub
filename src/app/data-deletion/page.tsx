import { CONTACT_EMAIL, LegalPage } from "@/components/legal-page";

export const metadata = { title: "Data Deletion — SocialsHub" };

export default function DataDeletionPage() {
  return (
    <LegalPage title="Data Deletion Instructions" updated="13 December 2026">
      <section>
        <h2>Disconnect a Facebook Page or Instagram account</h2>
        <p>
          In SocialsHub, go to <strong>Dashboard → Accounts</strong> and click{" "}
          <strong>Disconnect</strong> next to the account. Its access token is
          deleted immediately and SocialsHub can no longer publish, read
          comments/insights, or manage ads for it.
        </p>
        <p>
          You can also revoke access from Meta directly: Facebook Settings →
          Apps and Websites → SocialsHub → Remove. Revoking there invalidates
          the token even if you never return to SocialsHub.
        </p>
      </section>
      <section>
        <h2>Delete your SocialsHub data</h2>
        <p>
          To delete your user account and/or an entire workspace (brands,
          posts, media, comments, analytics, audit logs, and connected-account
          tokens), email{" "}
          <a className="font-medium text-brand-700 underline" href={`mailto:${CONTACT_EMAIL}`}>
            {CONTACT_EMAIL}
          </a>{" "}
          from the email address on the account with the subject{" "}
          <strong>&quot;Data deletion request&quot;</strong> and tell us:
        </p>
        <ul>
          <li>your account email,</li>
          <li>the workspace name(s) to delete (or &quot;all&quot;),</li>
          <li>whether you also want your user account deleted.</li>
        </ul>
        <p>
          We verify the request comes from the account owner, delete the data
          from our live systems within <strong>30 days</strong>, and confirm by
          email when done. Backups, if any, roll off within a further 30 days.
          Data we must keep by law (e.g. billing records) is retained only for
          that purpose.
        </p>
      </section>
      <section>
        <h2>What deletion does not remove</h2>
        <ul>
          <li>
            Posts already published to Facebook/Instagram — delete those on the
            platform itself (or before disconnecting, from the Page/account).
          </li>
          <li>Ad campaigns and billing history inside your Meta ad account.</li>
          <li>Messages or comments other people sent to your Page/account.</li>
        </ul>
      </section>
      <section>
        <h2>Meta data deletion callback</h2>
        <p>
          If you removed SocialsHub from your Facebook settings and Meta sent
          you here: email us as above with the subject &quot;Data deletion
          request&quot; and we will delete the data associated with your Meta
          account and confirm completion. (A signed automated callback endpoint
          will be added before public launch; until then email is the
          supported route and is honored within 30 days.)
        </p>
      </section>
    </LegalPage>
  );
}
