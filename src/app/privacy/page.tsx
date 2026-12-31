import Link from 'next/link';

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-[#F8F7F4] py-12 px-5">
      <div className="max-w-2xl mx-auto bg-white border border-[#E7E5E0] rounded-2xl p-8 space-y-5 text-[#44403C]">
        <div className="space-y-1">
          <Link href="/" className="text-sm text-[#0F5C5C] hover:underline">
            ← Back to Tovi Admin
          </Link>
          <h1 className="text-2xl font-semibold text-[#1C1917]">
            Tovi Privacy Policy
          </h1>
          <p className="text-xs text-[#78716C]">Last updated: December 2026</p>
        </div>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="font-semibold text-[#1C1917]">What Tovi Collects</h2>
          <p>
            Tovi stores the text notes, item locations, reminders, and preferred
            language you choose to share with the assistant so it can answer
            your questions later and trigger timely reminders on your device.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="font-semibold text-[#1C1917]">
            Microphone &amp; Voice Processing
          </h2>
          <p>
            The microphone is activated only when you tap the Speak button
            inside Tovi. Raw voice recordings are not permanently archived;
            only the text needed to remember your note or reminder is saved.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="font-semibold text-[#1C1917]">
            Exact Alarms &amp; Notifications
          </h2>
          <p>
            Tovi uses Android exact alarm scheduling solely to deliver
            user-requested reminders (such as medicine times) on schedule, even
            when the device is offline or restarted.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="font-semibold text-[#1C1917]">Deleting Your Data</h2>
          <p>
            You can delete any saved memory or reminder directly from the app
            at any time, or request complete account deletion from the Tovi
            administrator.
          </p>
        </section>
      </div>
    </main>
  );
}
