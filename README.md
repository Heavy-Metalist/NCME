# NCME
Commodity market analytics platform for New Constance

## Commodity icons

The original pixel artwork in [items.svg](assets/items.svg) and its palette
are dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
These are stylized representations, not official game textures.

In [items.js](assets/items.js), each row maps a sprite ID and hex color to
one or more market IDs separated by `|`. Bare IDs use the `minecraft:`
namespace. Use the full namespace for mods, for example `example:tin_ingot`.
Exact custom IDs such as `potion#apple cider` take priority over the base
item. Unknown IDs use a muted cube. Keep new sprite shapes within the
16 × 16 grid and use `currentColor` for their main fill.
