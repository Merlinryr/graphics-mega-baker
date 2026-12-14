//! Shelf packer shared by every atlas-making module (KTX2, MSDF glyphs, impostors, active frames).
//! Each image gets a slot = image + padding on every side, rounded up to `align`, placed on an `align` grid,
//! so block compression (4×4) and box-filtered mips (2^n) never mix two images.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub page: u32,
    /// Top-left of the image itself (inside its padded slot), in pixels.
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Page {
    pub w: u32,
    pub h: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Packing {
    /// One rect per input size, in input order.
    pub rects: Vec<Rect>,
    pub pages: Vec<Page>,
}

pub fn align_up(v: u32, a: u32) -> u32 {
    v.div_ceil(a) * a
}

struct Shelf {
    page: usize,
    y: u32,
    h: u32,
    x: u32,
}

/// Packs `sizes` into pages of at most `max`×`max`. `align` must be a power of two (≥ 1).
/// `max_pages` caps the page count: overflow is an error, so callers choose spill vs array explicitly.
pub fn pack(sizes: &[(u32, u32)], max: u32, padding: u32, align: u32, max_pages: u32) -> Result<Packing, String> {
    assert!(align.is_power_of_two());
    let max = max / align * align;
    let slot = |&(w, h): &(u32, u32)| (align_up(w + 2 * padding, align), align_up(h + 2 * padding, align));
    let mut order: Vec<usize> = (0..sizes.len()).collect();
    // Tallest first, then widest, then input order: deterministic and shelf-friendly.
    order.sort_by_key(|&i| (std::cmp::Reverse(slot(&sizes[i]).1), std::cmp::Reverse(slot(&sizes[i]).0), i));

    let mut pages: Vec<Page> = vec![];
    let mut shelves: Vec<Shelf> = vec![];
    let mut rects = vec![Rect { page: 0, x: 0, y: 0, w: 0, h: 0 }; sizes.len()];
    for i in order {
        let (sw, sh) = slot(&sizes[i]);
        if sw > max || sh > max {
            return Err(format!("image {i} ({}×{}) does not fit in {max}×{max}", sizes[i].0, sizes[i].1));
        }
        let fit = shelves.iter().position(|s| s.h >= sh && s.x + sw <= max);
        let s = match fit {
            Some(s) => s,
            None => {
                let page = match pages.iter().position(|p| p.h + sh <= max) {
                    Some(p) => p,
                    None if (pages.len() as u32) < max_pages => {
                        pages.push(Page { w: 0, h: 0 });
                        pages.len() - 1
                    }
                    None => return Err(format!("images do not fit in {max_pages} page(s) of {max}×{max}")),
                };
                shelves.push(Shelf { page, y: pages[page].h, h: sh, x: 0 });
                pages[page].h += sh;
                shelves.len() - 1
            }
        };
        let sh_ = &mut shelves[s];
        rects[i] = Rect { page: sh_.page as u32, x: sh_.x + padding, y: sh_.y + padding, w: sizes[i].0, h: sizes[i].1 };
        sh_.x += sw;
        let p = &mut pages[sh_.page];
        p.w = p.w.max(sh_.x);
    }
    Ok(Packing { rects, pages })
}

#[cfg(test)]
mod tests {
    use super::*;

    // V3: N rects, no overlap (slots included), inside bounds, block-aligned slots.
    #[test]
    fn no_overlap_in_bounds_aligned() {
        let mut seed = 12345u32;
        let mut rnd = |m: u32| {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            1 + seed % m
        };
        let sizes: Vec<_> = (0..300).map(|_| (rnd(120), rnd(120))).collect();
        let (pad, align, max) = (2, 8, 512);
        let p = pack(&sizes, max, pad, align, 64).unwrap();
        let slots: Vec<_> = p
            .rects
            .iter()
            .map(|r| (r.page, r.x - pad, r.y - pad, align_up(r.w + 2 * pad, align), align_up(r.h + 2 * pad, align)))
            .collect();
        for (i, a) in slots.iter().enumerate() {
            let pg = p.pages[a.0 as usize];
            assert!(a.1 + a.3 <= pg.w && a.2 + a.4 <= pg.h && pg.w <= max && pg.h <= max);
            assert!(a.1 % align == 0 && a.2 % align == 0 && a.3 % align == 0 && a.4 % align == 0);
            for b in &slots[i + 1..] {
                let apart = a.0 != b.0 || a.1 + a.3 <= b.1 || b.1 + b.3 <= a.1 || a.2 + a.4 <= b.2 || b.2 + b.4 <= a.2;
                assert!(apart, "{a:?} overlaps {b:?}");
            }
        }
        assert!(p.pages.len() > 1, "test set should spill into several pages");
        assert!(pack(&sizes, max, pad, align, 1).is_err());
        assert!(pack(&[(600, 1)], max, pad, align, 1).is_err());
    }
}
