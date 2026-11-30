//! Which apps are capturing audio input, from Core Audio's process objects (macOS 14.2+): the
//! same data behind the orange microphone dot.

use std::ffi::c_void;

/// Lowercased bundle identifiers (or process names, for programs without one) of the apps
/// capturing audio input right now. This app's own capture is left out.
pub fn users() -> Vec<String> {
    #[repr(C)]
    struct Address {
        selector: u32,
        scope: u32,
        element: u32,
    }
    #[link(name = "CoreAudio", kind = "framework")]
    unsafe extern "C" {
        fn AudioObjectGetPropertyDataSize(object: u32, address: *const Address, qualifier_size: u32, qualifier: *const c_void, size: *mut u32) -> i32;
        fn AudioObjectGetPropertyData(object: u32, address: *const Address, qualifier_size: u32, qualifier: *const c_void, size: *mut u32, data: *mut c_void) -> i32;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFStringGetCString(string: *const c_void, buffer: *mut u8, size: isize, encoding: u32) -> u8;
        fn CFRelease(object: *const c_void);
    }
    // Four-character codes from <CoreAudio/AudioHardware.h>.
    const SYSTEM_OBJECT: u32 = 1;
    const PROCESS_OBJECT_LIST: u32 = u32::from_be_bytes(*b"prs#");
    const PROCESS_PID: u32 = u32::from_be_bytes(*b"ppid");
    const PROCESS_BUNDLE_ID: u32 = u32::from_be_bytes(*b"pbid");
    const PROCESS_IS_RUNNING_INPUT: u32 = u32::from_be_bytes(*b"piri");
    const SCOPE_GLOBAL: u32 = u32::from_be_bytes(*b"glob");
    const UTF8: u32 = 0x0800_0100;
    let address = |selector| Address { selector, scope: SCOPE_GLOBAL, element: 0 };

    /// Reads a fixed-size property; `None` when the object does not have it.
    fn read<T: Copy>(object: u32, address: &Address, initial: T) -> Option<T> {
        let mut value = initial;
        let mut size = size_of::<T>() as u32;
        // SAFETY: `value` is a valid, writable `T` and `size` is its size in bytes.
        let status = unsafe { AudioObjectGetPropertyData(object, address, 0, std::ptr::null(), &mut size, (&raw mut value).cast()) };
        (status == 0 && size as usize == size_of::<T>()).then_some(value)
    }

    // Process objects exist since macOS 14.2; on older systems the list is simply missing.
    let list = address(PROCESS_OBJECT_LIST);
    let mut size = 0u32;
    // SAFETY: plain out-parameter call.
    if unsafe { AudioObjectGetPropertyDataSize(SYSTEM_OBJECT, &list, 0, std::ptr::null(), &mut size) } != 0 {
        return Vec::new();
    }
    let mut objects = vec![0u32; size as usize / size_of::<u32>()];
    // SAFETY: `objects` holds `size` writable bytes; Core Audio updates `size` to what it wrote.
    if unsafe { AudioObjectGetPropertyData(SYSTEM_OBJECT, &list, 0, std::ptr::null(), &mut size, objects.as_mut_ptr().cast()) } != 0 {
        return Vec::new();
    }
    objects.truncate(size as usize / size_of::<u32>());

    let own_pid = std::process::id() as i32;
    let mut users = Vec::new();
    for object in objects {
        if read(object, &address(PROCESS_IS_RUNNING_INPUT), 0u32).unwrap_or(0) == 0 {
            continue;
        }
        let pid = read(object, &address(PROCESS_PID), -1i32).unwrap_or(-1);
        if pid == own_pid {
            continue;
        }
        let mut name = String::new();
        if let Some(string) = read(object, &address(PROCESS_BUNDLE_ID), std::ptr::null::<c_void>()).filter(|s| !s.is_null()) {
            let mut buffer = [0u8; 512];
            // SAFETY: `string` is a CFString we own (Core Audio follows the "get" rule with a +1
            // reference here); the buffer is writable and its length is passed along.
            unsafe {
                if CFStringGetCString(string, buffer.as_mut_ptr(), buffer.len() as isize, UTF8) != 0 {
                    name = std::ffi::CStr::from_bytes_until_nul(&buffer).map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
                }
                CFRelease(string);
            }
        }
        // Command-line programs have no bundle: fall back to the process name.
        if name.is_empty() && pid > 0 {
            let pid = sysinfo::Pid::from_u32(pid as u32);
            if let Ok(mut system) = sysinfo::System::new() {
                system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
                name = system.process(pid).map(|p| p.name().to_string_lossy().to_lowercase()).unwrap_or_default();
            }
        }
        if !name.is_empty() {
            users.push(name);
        }
    }
    users
}
