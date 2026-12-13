import { CONTACT_EMAIL, LegalPage } from "@/components/legal-page";

export const metadata = { title: "Privacy Policy — SocialsHub" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="13 December 2026">
      <section>
        <h2>Who we are</h2>
        <p>
          SocialsHub is a social media management platform for agencies,
          businesses, and creators. This policy explains what data we collect,
          why, and the choices you have. Questions:{" "}
          <a className="font-medium text-brand-700 underline" href={`mailto:${CONTACT_EMAIL}`}>
            {CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>
      <section>
        <h2>Data we collect</h2>
        <ul>
          <li>
            <strong>Account data:</strong> your name, email address, and a hashed
            password (never the plain password).
          </li>
          <li>
            <strong>Workspace data:</strong> brands/clients you create, brand
            profiles, posts, media you upload, schedules, saved replies, and
            team memberships/roles.
          </li>
          <li>
            <strong>Connected social accounts:</strong> when you connect a
            Facebook Page or Instagram Business account via Meta OAuth, we store
            the account name/id and an access token encrypted at rest
            (AES-256-GCM). We use it only to publish, read comments/insights,
            and manage ads <em>that you initiate</em> in SocialsHub.
          </li>
          <li>
            <strong>Platform content:</strong> comments, post insights, and ad
            performance data returned by Meta&apos;s official APIs for accounts
            you connected.
          </li>
          <li>
            <strong>Operational data:</strong> audit logs of actions in your
            workspace (who published/approved/activated what), and AI
            generation usage counts.
          </li>
        </ul>
      </section>
      <section>
        <h2>How we use it</h2>
        <ul>
          <li>To provide the service: scheduling, publishing, inbox, analytics, ads, and the AI marketing agent.</li>
          <li>To enforce plan limits and keep workspaces isolated from each other.</li>
          <li>To secure accounts (rate limiting, audit trails, webhook signature verification).</li>
        </ul>
        <p>
          We do <strong>not</strong> sell your data, run fake engagement, send
          mass DMs, or use your content to train models. AI features send only
          the brand context needed for a draft to our AI provider, never your
          access tokens or passwords.
        </p>
      </section>
      <section>
        <h2>Meta Platform data</h2>
        <p>
          Data obtained through Meta APIs is used only to provide SocialsHub
          features to the workspace that connected the account, consistent with
          Meta&apos;s Platform Terms. Disconnecting an account in SocialsHub
          deletes its stored token immediately. You can also remove
          SocialsHub&apos;s access anytime in your Facebook Settings → Apps and
          Websites.
        </p>
      </section>
      <section>
        <h2>Sharing</h2>
        <p>
          We share data only with processors needed to run the service
          (hosting/database, media storage, payment processing when billing is
          enabled, and the AI provider for generation requests), each limited
          to what their function requires, or when legally required.
        </p>
      </section>
      <section>
        <h2>Retention &amp; deletion</h2>
        <p>
          Workspace data is kept while your workspace exists. See our{" "}
          <a className="font-medium text-brand-700 underline" href="/data-deletion">
            Data Deletion
          </a>{" "}
          page for how to disconnect accounts or request full deletion.
        </p>
      </section>
      <section>
        <h2>Your rights</h2>
        <p>
          You may request access, correction, export, or deletion of your
          personal data by emailing{" "}
          <a className="font-medium text-brand-700 underline" href={`mailto:${CONTACT_EMAIL}`}>
            {CONTACT_EMAIL}
          </a>
          . We respond within 30 days.
        </p>
      </section>
      <section>
        <h2>Changes</h2>
        <p>
          Material changes to this policy will be announced in the app or by
          email before they take effect.
        </p>
      </section>
    </LegalPage>
  );
}
