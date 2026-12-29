// Drawn only on Windows; Mac and Linux badges take a number.
#![cfg_attr(not(windows), allow(dead_code))]

//! The unread count as a small red dot, for the Windows taskbar overlay
//! (Mac and Linux draw their own dock badge from a number).

pub const SIZE: u32 = 32;

/// 3×5 pixel digits, one row per byte, high bit on the left.
const GLYPHS: [[u8; 5]; 11] = [
    [0b111, 0b101, 0b101, 0b101, 0b111], // 0
    [0b010, 0b110, 0b010, 0b010, 0b111], // 1
    [0b111, 0b001, 0b111, 0b100, 0b111], // 2
    [0b111, 0b001, 0b111, 0b001, 0b111], // 3
    [0b101, 0b101, 0b111, 0b001, 0b001], // 4
    [0b111, 0b100, 0b111, 0b001, 0b111], // 5
    [0b111, 0b100, 0b111, 0b101, 0b111], // 6
    [0b111, 0b001, 0b010, 0b010, 0b010], // 7
    [0b111, 0b101, 0b111, 0b101, 0b111], // 8
    [0b111, 0b101, 0b111, 0b001, 0b111], // 9
    [0b000, 0b010, 0b111, 0b010, 0b000], // +
];

pub fn label(n: u32) -> String {
    if n > 99 {
        "99+".into()
    } else {
        n.to_string()
    }
}

/// RGBA pixels, SIZE × SIZE.
pub fn render(n: u32) -> Vec<u8> {
    let mut px = vec![0u8; (SIZE * SIZE * 4) as usize];
    let c = (SIZE as f32 - 1.0) / 2.0;
    let r = SIZE as f32 / 2.0 - 0.5;
    for y in 0..SIZE {
        for x in 0..SIZE {
            let d = ((x as f32 - c).powi(2) + (y as f32 - c).powi(2)).sqrt();
            // A soft edge so the circle isn't jagged.
            let a = (r - d + 0.5).clamp(0.0, 1.0);
            if a > 0.0 {
                let i = ((y * SIZE + x) * 4) as usize;
                px[i..i + 4].copy_from_slice(&[0xe5, 0x48, 0x4d, (a * 255.0) as u8]);
            }
        }
    }
    let glyphs: Vec<usize> = label(n)
        .chars()
        .map(|ch| ch.to_digit(10).map(|d| d as usize).unwrap_or(10))
        .collect();
    // Two digits fit at 3× scale; three need 2×.
    let scale: u32 = if glyphs.len() > 2 { 2 } else { 3 };
    let gap = scale;
    let w = glyphs.len() as u32 * 3 * scale + (glyphs.len() as u32 - 1) * gap;
    let h = 5 * scale;
    let (x0, y0) = ((SIZE - w) / 2, (SIZE - h) / 2);
    for (k, g) in glyphs.iter().enumerate() {
        let gx = x0 + k as u32 * (3 * scale + gap);
        for (row, bits) in GLYPHS[*g].iter().enumerate() {
            for col in 0..3u32 {
                if bits & (0b100 >> col) == 0 {
                    continue;
                }
                for dy in 0..scale {
                    for dx in 0..scale {
                        let x = gx + col * scale + dx;
                        let y = y0 + row as u32 * scale + dy;
                        let i = ((y * SIZE + x) * 4) as usize;
                        px[i..i + 4].copy_from_slice(&[0xff, 0xff, 0xff, 0xff]);
                    }
                }
            }
        }
    }
    px
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels() {
        assert_eq!(label(3), "3");
        assert_eq!(label(42), "42");
        assert_eq!(label(250), "99+");
    }

    #[test]
    fn draws_a_red_dot_with_white_digits() {
        for n in [1, 12, 100] {
            let px = render(n);
            assert_eq!(px.len(), (SIZE * SIZE * 4) as usize);
            let white = px
                .chunks(4)
                .filter(|p| p == &[0xff, 0xff, 0xff, 0xff])
                .count();
            let red = px
                .chunks(4)
                .filter(|p| p[0] == 0xe5 && p[3] == 0xff)
                .count();
            assert!(white > 20, "{n}: {white} white pixels");
            assert!(red > 400, "{n}: {red} red pixels");
            // Corners stay transparent.
            assert_eq!(px[3], 0);
        }
    }
}
