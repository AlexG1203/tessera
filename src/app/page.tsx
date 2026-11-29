import { Logo } from "@/components/shared/Logo";
import { Money } from "@/components/shared/Money";
import { DemoChip } from "@/components/shared/DemoChip";
import { Button } from "@/components/ui/button";

const swatches = [
  ["Ink", "bg-ink text-paper"],
  ["Paper", "bg-paper text-ink border border-sand"],
  ["Sand", "bg-sand text-ink"],
  ["Terracotta", "bg-terracotta text-on-primary"],
  ["Lapis", "bg-lapis text-on-primary"],
  ["Success", "bg-success text-on-primary"],
  ["Warning", "bg-warning text-on-primary"],
  ["Danger", "bg-danger text-on-primary"],
] as const;

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-12 sm:px-6">
      <Logo className="text-4xl" />
      <h1 className="mt-8 text-4xl sm:text-5xl">Find the night. Bring your crew.</h1>
      <p className="mt-4 max-w-xl text-lg text-text-secondary">
        Tessera is an open event commerce and experience platform. This is the foundation build: tokens, fonts and base
        components.
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button>Get tickets</Button>
        <Button variant="secondary">Buy with friends</Button>
        <Button variant="tertiary">Details</Button>
        <DemoChip>Fictional events and data</DemoChip>
      </div>
      <p className="mt-6 text-base">
        All-in price from <Money cents={2952} className="font-mono" /> <span className="text-text-secondary">(fees included)</span>
      </p>
      <ul className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {swatches.map(([name, cls]) => (
          <li key={name} className={`rounded-md p-4 text-sm font-medium ${cls}`}>
            {name}
          </li>
        ))}
      </ul>
    </main>
  );
}
