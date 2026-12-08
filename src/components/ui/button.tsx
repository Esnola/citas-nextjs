import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
// shadcn Button primitive, styled with this app's provisional tokens.
const buttonVariants = cva("inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-5 py-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-700 disabled:pointer-events-none disabled:opacity-50",{
  variants:{variant:{default:"bg-primary text-primary-foreground hover:bg-teal-900",secondary:"bg-secondary text-foreground hover:bg-teal-100"}},
  defaultVariants:{variant:"default"},
});
export function Button({className,variant,asChild=false,...props}:React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & {asChild?:boolean}) {
  const Comp=asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({variant,className}))} {...props}/>;
}
