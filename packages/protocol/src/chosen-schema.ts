import { z } from 'zod'

/**
 * Validates with the schema the value itself calls for. What that schema answers is kept as it is,
 * issues, words and paths, where `z.union` reports "Invalid input" in place of its branches' own.
 */
export class ChosenSchema<Output, Input> extends z.ZodType<Output, z.ZodTypeDef, Input> {
  constructor(private readonly choose: (value: unknown) => z.ZodType<Output, z.ZodTypeDef, Input>) {
    super({})
  }

  override _parse(input: z.ParseInput): z.ParseReturnType<Output> {
    return this.choose(input.data)._parse(input)
  }
}
