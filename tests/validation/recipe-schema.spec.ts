import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'fs'
import { join } from 'path'
import type { Recipe, RecipeManifest, Ingredient, CookLogEntry } from '@/types/recipe'

// Helper to load all recipe files (excluding index.json)
function loadAllRecipes(): Array<{ id: string } & Recipe> {
  const recipesDir = join(process.cwd(), 'public/recipes')
  const files = readdirSync(recipesDir).filter(
    (f) => f.endsWith('.json') && f !== 'index.json' && f !== 'cost-rates.json'
  )
  return files.map((file) => {
    const content = JSON.parse(
      readFileSync(join(recipesDir, file), 'utf-8')
    ) as Recipe
    return { id: file.replace('.json', ''), ...content }
  })
}

// Helper to load recipe manifest
function loadManifest(): RecipeManifest {
  const manifestPath = join(process.cwd(), 'public/recipes/index.json')
  return JSON.parse(readFileSync(manifestPath, 'utf-8')) as RecipeManifest
}

// Valid units - grams or 'whole' for count-based items like eggs
const VALID_UNITS = ['g', 'whole']
const INVALID_UNITS = ['cups', 'cup', 'tbsp', 'tsp', 'tablespoon', 'teaspoon', 'oz', 'ounce', 'lb', 'pound']

describe('Recipe JSON Validation', () => {
  const recipes = loadAllRecipes()

  describe.each(recipes)('$id', (recipe) => {
    // D1: Units - grams only (with exception for count-based items)
    it('uses grams only for ingredient amounts', () => {
      const allIngredients: Ingredient[] = []

      // Collect all ingredients from all stages
      for (const stage of recipe.stages) {
        if (stage.gather?.ingredients) {
          allIngredients.push(...stage.gather.ingredients)
        }
      }

      for (const ingredient of allIngredients) {
        // Check that unit is valid
        expect(
          VALID_UNITS.includes(ingredient.unit),
          `Ingredient "${ingredient.name}" has invalid unit "${ingredient.unit}". Must be one of: ${VALID_UNITS.join(', ')}`
        ).toBe(true)

        // Ensure no invalid units are used
        expect(
          INVALID_UNITS.includes(ingredient.unit.toLowerCase()),
          `Ingredient "${ingredient.name}" uses prohibited unit "${ingredient.unit}"`
        ).toBe(false)
      }
    })

    // D5: Exit conditions required on all states
    it('has exit_condition on all states', () => {
      for (const state of recipe.states) {
        expect(
          state.exit_condition,
          `State "${state.id}" is missing exit_condition`
        ).toBeDefined()

        expect(
          state.exit_condition.trim().length > 0,
          `State "${state.id}" has empty exit_condition`
        ).toBe(true)
      }
    })

    // D6: Breakdown sums match total
    it('ingredient breakdown amounts sum to total', () => {
      const allIngredients: Ingredient[] = []

      // Collect all ingredients from all stages
      for (const stage of recipe.stages) {
        if (stage.gather?.ingredients) {
          allIngredients.push(...stage.gather.ingredients)
        }
      }

      for (const ingredient of allIngredients) {
        if (ingredient.breakdown && ingredient.breakdown.length > 0) {
          const breakdownSum = ingredient.breakdown.reduce(
            (sum, b) => sum + b.amount,
            0
          )

          expect(
            breakdownSum,
            `Ingredient "${ingredient.name}" breakdown sum (${breakdownSum}) does not match total (${ingredient.total})`
          ).toBeCloseTo(ingredient.total, 2)
        }
      }
    })

    // D14: Version summaries on changelog entries
    it('has non-empty summary on all changelog entries', () => {
      if (recipe.change_log) {
        for (const entry of recipe.change_log) {
          expect(
            entry.summary,
            `Changelog entry for version "${entry.version}" is missing summary`
          ).toBeDefined()

          expect(
            entry.summary.trim().length > 0,
            `Changelog entry for version "${entry.version}" has empty summary`
          ).toBe(true)
        }
      }
    })

    // D4: Timer only on passive states (RISE, BAKE, COOL, REST, PROOF, FERMENT, RETARD, TEMPER)
    it('has timer: true only on passive states', () => {
      const passivePatterns = [
        /rise/i,
        /bake/i,
        /cool/i,
        /rest/i,
        /proof/i,
        /ferment/i,
        /retard/i,
        /temper/i,
        /autolyse.*rest/i,
        /preheat/i,
        /simmer/i,
        /steep/i,
        /chill/i,
        /cook.*pearl/i,
        /infuse/i,
        /bloom/i,
        /soak/i,
        /marinate/i,
        /age/i,
        /boil/i,
        /pressure/i,
        /toast/i,
        /roast/i,
        /hydrate/i,
        /freeze/i
      ]

      for (const state of recipe.states) {
        if (state.timer === true) {
          const isPassive = passivePatterns.some((pattern) =>
            pattern.test(state.id) || pattern.test(state.title)
          )

          expect(
            isPassive,
            `State "${state.id}" (${state.title}) has timer: true but is not a passive state`
          ).toBe(true)
        }
      }
    })

    // Photo paths exist on disk
    it('cook_log photo paths exist on disk', () => {
      if (recipe.cook_log) {
        for (const entry of recipe.cook_log) {
          if (entry.photos) {
            for (const photo of entry.photos) {
              const srcPath = join(process.cwd(), 'public', photo.src)
              const thumbPath = join(process.cwd(), 'public', photo.thumb)

              expect(
                existsSync(srcPath),
                `Photo src "${photo.src}" does not exist at ${srcPath}`
              ).toBe(true)

              expect(
                existsSync(thumbPath),
                `Photo thumb "${photo.thumb}" does not exist at ${thumbPath}`
              ).toBe(true)

              expect(
                photo.alt.trim().length > 0,
                `Photo "${photo.src}" has empty alt text`
              ).toBe(true)
            }
          }
        }
      }
    })

    // D7: Gather sections on stages that introduce new ingredients; other stages null
    it('has gather section only on stages that introduce ingredients', () => {
      for (const stage of recipe.stages) {
        if (stage.gather !== null) {
          const hasIngredients = stage.gather.ingredients && stage.gather.ingredients.length > 0
          const hasEquipmentOrVessels = (stage.gather.equipment && stage.gather.equipment.length > 0) ||
            (stage.gather.vessels && stage.gather.vessels.length > 0)
          expect(
            hasIngredients || hasEquipmentOrVessels,
            `Stage "${stage.id}" has non-null gather but no ingredients, equipment, or vessels`
          ).toBe(true)
        }
      }
    })

    // D16: Nutrition block — when present, must have non-null totals and perServing
    // Null nutrition is valid for new recipes (F20 shows "Not yet calculated")
    it('has valid nutrition block when present', () => {
      if (recipe.nutrition === null || recipe.nutrition === undefined) {
        // Null/undefined nutrition is acceptable — UI shows placeholder (F20)
        return
      }

      expect(
        recipe.nutrition.totals,
        'nutrition.totals is missing'
      ).toBeDefined()

      expect(
        recipe.nutrition.perServing,
        'nutrition.perServing is missing'
      ).toBeDefined()

      // Verify totals has required nutrient fields
      expect(recipe.nutrition.totals.calories).toBeGreaterThanOrEqual(0)
      expect(recipe.nutrition.perServing.calories).toBeGreaterThanOrEqual(0)
    })

    // S1: meta.source is object with required name field
    it('has meta.source as object with non-empty name', () => {
      expect(
        recipe.meta.source,
        'meta.source is missing'
      ).toBeDefined()

      expect(
        typeof recipe.meta.source,
        'meta.source must be an object'
      ).toBe('object')

      expect(
        recipe.meta.source!.name,
        'meta.source.name is missing'
      ).toBeDefined()

      expect(
        recipe.meta.source!.name.trim().length > 0,
        'meta.source.name must be non-empty'
      ).toBe(true)
    })

    // S2: meta.source.url is valid URL format when present
    it('has valid URL format for meta.source.url when present', () => {
      if (recipe.meta.source?.url) {
        expect(
          () => new URL(recipe.meta.source!.url!),
          `meta.source.url "${recipe.meta.source.url}" is not a valid URL`
        ).not.toThrow()
      }
    })

    // S3: meta.source.type is valid enum when present
    it('has valid source type enum when present', () => {
      const validTypes = ['original', 'adapted', 'inspired']
      if (recipe.meta.source?.type) {
        expect(
          validTypes.includes(recipe.meta.source.type),
          `meta.source.type "${recipe.meta.source.type}" must be one of: ${validTypes.join(', ')}`
        ).toBe(true)
      }
    })

    // S4: next_time[] items are objects with required text field
    it('has structured next_time entries with non-empty text', () => {
      if (recipe.cook_log) {
        for (const entry of recipe.cook_log) {
          if (entry.next_time) {
            for (const item of entry.next_time) {
              expect(
                typeof item,
                'next_time entry must be an object'
              ).toBe('object')

              expect(
                item.text,
                'next_time entry is missing text field'
              ).toBeDefined()

              expect(
                item.text.trim().length > 0,
                'next_time entry has empty text'
              ).toBe(true)
            }
          }
        }
      }
    })

    // S5: next_time[].source is non-empty string when present
    it('has non-empty source string on next_time entries when present', () => {
      if (recipe.cook_log) {
        for (const entry of recipe.cook_log) {
          if (entry.next_time) {
            for (const item of entry.next_time) {
              if (item.source !== undefined) {
                expect(
                  typeof item.source,
                  `next_time source must be a string, got ${typeof item.source}`
                ).toBe('string')

                expect(
                  item.source.trim().length > 0,
                  'next_time source must be non-empty when present'
                ).toBe(true)
              }
            }
          }
        }
      }
    })

    // F33 (PF-237): every cook_log entry has an ingredients[] snapshot
    it('every cook_log entry has an ingredients snapshot (F33)', () => {
      if (recipe.cook_log) {
        for (const entry of recipe.cook_log) {
          if (entry.status === 'in_progress') continue
          expect(
            entry.ingredients,
            `cook_log entry ${entry.date} (v${entry.version}) is missing ingredients[] snapshot — run scripts/sync-ingredient-snapshots.ts`
          ).toBeDefined()
          expect(
            Array.isArray(entry.ingredients),
            `cook_log entry ${entry.date} ingredients must be an array`
          ).toBe(true)
          expect(
            entry.ingredients!.length > 0,
            `cook_log entry ${entry.date} ingredients[] must not be empty`
          ).toBe(true)
        }
      }
    })

    // F34 (PF-237): every change_log entry has an ingredients[] snapshot
    it('every change_log entry has an ingredients snapshot (F34)', () => {
      if (recipe.change_log) {
        for (const entry of recipe.change_log) {
          expect(
            entry.ingredients,
            `change_log entry v${entry.version} is missing ingredients[] snapshot — run scripts/sync-ingredient-snapshots.ts`
          ).toBeDefined()
          expect(
            Array.isArray(entry.ingredients),
            `change_log entry v${entry.version} ingredients must be an array`
          ).toBe(true)
          expect(
            entry.ingredients!.length > 0,
            `change_log entry v${entry.version} ingredients[] must not be empty`
          ).toBe(true)
        }
      }
    })

    // F35 (PF-237): snapshot ingredient breakdowns sum to total (D6 extension)
    it('snapshot ingredient breakdown amounts sum to total (F35)', () => {
      type Snap = NonNullable<NonNullable<typeof recipe.change_log>[number]['ingredients']>
      const allSnapshots: Array<{ source: string; snapshot: Snap }> = []
      if (recipe.change_log) {
        for (const e of recipe.change_log) {
          if (e.ingredients) allSnapshots.push({ source: `change_log v${e.version}`, snapshot: e.ingredients })
        }
      }
      if (recipe.cook_log) {
        for (const e of recipe.cook_log) {
          if (e.ingredients) allSnapshots.push({ source: `cook_log ${e.date}`, snapshot: e.ingredients })
        }
      }

      for (const { source, snapshot } of allSnapshots) {
        for (const group of snapshot) {
          for (const ing of group.ingredients) {
            if (ing.breakdown && ing.breakdown.length > 0) {
              const sum = ing.breakdown.reduce((acc, b) => acc + b.amount, 0)
              expect(
                Math.abs(sum - ing.total),
                `${source} ingredient "${ing.name}" breakdown sum (${sum}) differs from total (${ing.total}) by more than 2g`
              ).toBeLessThanOrEqual(2)
            }
          }
        }
      }
    })
  })
})

// Manifest validation
describe('Recipe Manifest Validation', () => {
  let manifest: RecipeManifest
  let recipes: Array<{ id: string } & Recipe>

  beforeAll(() => {
    manifest = loadManifest()
    recipes = loadAllRecipes()
  })

  // Verify all recipes in manifest have corresponding files
  it('all manifest recipes have corresponding files', () => {
    const loadedRecipeIds = recipes.map((r) => r.id)

    for (const entry of manifest.recipes) {
      const expectedId = entry.file.replace('.json', '')
      expect(
        loadedRecipeIds.includes(expectedId),
        `Manifest recipe "${entry.id}" references file "${entry.file}" which does not exist`
      ).toBe(true)
    }
  })

  // Verify manifest recipe IDs match file-derived IDs
  it('manifest recipe IDs are consistent with filenames', () => {
    for (const entry of manifest.recipes) {
      const fileBasedId = entry.file.replace('.json', '')
      expect(
        entry.id,
        `Manifest entry ID "${entry.id}" does not match filename "${entry.file}"`
      ).toBe(fileBasedId)
    }
  })
})
