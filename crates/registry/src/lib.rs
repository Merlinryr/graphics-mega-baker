use baker_core::Module;

/// The module list, part 2 of 2: one entry per module.
pub static MODULES: &[&dyn Module] = &[&dummy::Dummy];

pub fn get(id: &str) -> Option<&'static dyn Module> {
    MODULES.iter().copied().find(|m| m.id() == id)
}
