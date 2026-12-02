import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-sm font-medium transition-[background-color,opacity] duration-150 ease-out disabled:pointer-events-none disabled:opacity-50 min-h-11 px-4 text-base",
  {
    variants: {
      variant: {
        primary: "bg-terracotta text-on-primary hover:brightness-95",
        secondary: "border border-control bg-transparent text-ink hover:bg-sand",
        tertiary: "bg-transparent text-ink underline-offset-4 hover:underline",
        destructive: "border border-danger bg-transparent text-danger hover:bg-danger hover:text-on-primary",
      },
      density: { comfortable: "", dense: "min-h-9 px-3 text-sm" },
    },
    defaultVariants: { variant: "primary", density: "comfortable" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, density, type = "button", ...props },
  ref,
) {
  return <button ref={ref} type={type} className={cn(buttonVariants({ variant, density }), className)} {...props} />;
});
