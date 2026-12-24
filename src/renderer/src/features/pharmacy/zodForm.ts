import { useEffect, type FormEvent } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type DefaultValues, type FieldValues, type Path, type SubmitHandler, type UseFormReturn } from 'react-hook-form';
import { z } from 'zod';
import { num } from './pharmacyApi';

/* Number fields keep the text as typed: an empty one is not a 0 while it is being filled in. */

export const requiredText = (message: string): z.ZodString => z.string().trim().min(1, message);
export const numberText = (valid: (n: number) => boolean, message: string): z.ZodString =>
  z.string().refine((text) => valid(num(text)), message);
/** Money or a quantity that may stay empty. */
export const amountText = (): z.ZodString => numberText((n) => n >= 0, 'Enter 0 or more.');
export const isCount = (n: number): boolean => Number.isInteger(n) && n > 0;

/**
 * Every form of the pharmacy. Errors show under their fields after the first try to save, and
 * from then on the whole form is checked with each change, because some rules look at two fields.
 */
export function useZodForm<T extends FieldValues>(schema: z.ZodType<T, T>, defaultValues: T): UseFormReturn<T> {
  const form = useForm<T>({
    resolver: zodResolver(schema),
    defaultValues: defaultValues as DefaultValues<T>,
    reValidateMode: 'onSubmit',
  });
  const { isSubmitted, errors } = form.formState;
  // Before the first save only what is marked already, such as one line of a bill.
  const marked = Object.keys(errors).join();
  useEffect(() => {
    if (!isSubmitted && !marked) return undefined;
    const changes = form.watch((_, { name }) => {
      // Without a name the form was emptied for the next entry: nothing is wrong in it yet.
      if (!name) return;
      void (isSubmitted ? form.trigger() : form.trigger(marked.split(',') as Path<T>[]));
    });
    return () => changes.unsubscribe();
  }, [form, isSubmitted, marked]);
  return form;
}

/** Changes several fields together. */
export function setFields<T extends FieldValues>(form: UseFormReturn<T>, change: Partial<T>): void {
  for (const key of Object.keys(change)) form.setValue(key as Path<T>, change[key] as never);
}

/** For a form in a dialog: its submit must not also reach the form of the page behind it. */
export const onSubmit =
  <T extends FieldValues>(form: UseFormReturn<T>, save: SubmitHandler<T>) =>
  (e: FormEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    void form.handleSubmit(save)(e as never);
  };
