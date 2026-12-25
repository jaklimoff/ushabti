import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import styles from "./settings.module.css";

/* Six dots, on every row and chip of Settings that drags: one grip reads as
   one gesture. It is the only thing that lifts a row, so the boxes on the row
   still take a press. */
export function Grip({ className, ...rest }: React.ComponentPropsWithRef<"button">) {
  return (
    <button type="button" className={`${styles.grip} ${className ?? ""}`.trim()} {...rest}>
      <span />
      <span />
      <span />
      <span />
      <span />
      <span />
    </button>
  );
}

/* A row of Settings that drags by its grip: what the row wears, and what the
   grip takes. */
export function useGripRow(id: string) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, transition: { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" } });
  return {
    setNodeRef,
    isDragging,
    style: { transform: CSS.Translate.toString(transform), transition: transition ?? undefined },
    grip: { ref: setActivatorNodeRef, ...attributes, ...listeners },
  };
}
