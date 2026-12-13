import { CONTACT_EMAIL, LegalPage } from "@/components/legal-page";

export const metadata = { title: "Terms of Service — SocialsHub" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="13 December 2026">
      <section>
        <h2>The service</h2>
        <p>
          SocialsHub lets you manage social media for your own brands or your
          clients&apos; brands: content creation, scheduling, publishing,
          comments, analytics, advertising, and AI-assisted drafting. By using
          SocialsHub you agree to these terms and to the terms of the platforms
          you connect (including Meta&apos;s Platform Terms and advertising
          policies).
        </p>
      </section>
      <section>
        <h2>Your account &amp; workspaces</h2>
        <ul>
          <li>You are responsible for activity under your account and for keeping your password secure.</li>
          <li>Only connect social accounts you own or are authorized to manage.</li>
          <li>Workspace owners control members, roles, plan, and ad budget caps; invited members must keep their access within their role.</li>
        </ul>
      </section>
      <section>
        <h2>Acceptable use</h2>
        <ul>
          <li>No fake engagement, bought followers/likes, engagement bait, spam, or mass unsolicited messages.</li>
          <li>No content that is unlawful, deceptive, infringing, or violates a connected platform&apos;s policies.</li>
          <li>No attempting to access another workspace&apos;s data, bypass plan limits, or abuse rate limits/APIs.</li>
          <li>AI drafts are suggestions — you are responsible for reviewing content before it publishes, including prices and claims.</li>
        </ul>
      </section>
      <section>
        <h2>Ads &amp; spend</h2>
        <p>
          Campaigns created in SocialsHub start <strong>paused</strong>. Only a
          workspace owner/admin can activate them, subject to the workspace
          daily budget cap. Ad spend is charged by Meta to your ad account, not
          by SocialsHub; you are responsible for your ad account, payment
          method, and compliance with Meta advertising policies.
        </p>
      </section>
      <section>
        <h2>Plans &amp; billing</h2>
        <p>
          Plans limit clients, connected accounts, seats, and monthly AI
          generations as shown on the Pricing/Billing pages. Paid plans renew
          until cancelled; cancellation returns the workspace to the Free plan
          at the end of the paid period (or immediately for manual/offline
          arrangements). Fees already paid are non-refundable except where
          required by law.
        </p>
      </section>
      <section>
        <h2>Availability &amp; liability</h2>
        <p>
          SocialsHub depends on third-party APIs (Meta, hosting, AI providers)
          whose availability and policies can change; scheduled publishing is
          engineered to be exactly-once but cannot be guaranteed against
          platform outages. To the extent permitted by law, SocialsHub is
          provided &quot;as is&quot; and our liability is limited to the fees you
          paid in the previous 3 months.
        </p>
      </section>
      <section>
        <h2>Termination &amp; data</h2>
        <p>
          You may stop using SocialsHub at any time and request deletion as
          described on the{" "}
          <a className="font-medium text-brand-700 underline" href="/data-deletion">
            Data Deletion
          </a>{" "}
          page. We may suspend workspaces that violate these terms or platform
          policies.
        </p>
      </section>
      <section>
        <h2>Contact</h2>
        <p>
          Questions about these terms:{" "}
          <a className="font-medium text-brand-700 underline" href={`mailto:${CONTACT_EMAIL}`}>
            {CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>
    </LegalPage>
  );
}
