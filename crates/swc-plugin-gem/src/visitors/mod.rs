pub mod agent;
pub mod hmr;
pub mod html_minify;
pub mod import;
pub mod memo;
pub mod path;
pub mod preload;
pub mod selector;
pub mod ssr;
pub mod style_minify;

use std::hash::{DefaultHasher, Hash, Hasher};

/// Hashes of strings like filenames, used to generate stable keys
fn hash_string(s: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    s.hash(&mut hasher);
    hasher.finish()
}
