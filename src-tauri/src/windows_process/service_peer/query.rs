//! Local-only WMI, no credentials, global security settings or process
//! inventory. Query just the owned job member or the accepted TCP connection.
use windows::Win32::System::{
    Com::{
        CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
        CoSetProxyBlanket, CoUninitialize, EOAC_NONE, RPC_C_AUTHN_LEVEL_CALL,
        RPC_C_IMP_LEVEL_IMPERSONATE,
    },
    Rpc::{RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE},
    Variant::VARIANT,
    Wmi::{
        IWbemClassObject, IWbemLocator, IWbemServices, WBEM_FLAG_CONNECT_USE_MAX_WAIT,
        WBEM_FLAG_FORWARD_ONLY, WBEM_FLAG_RETURN_IMMEDIATELY, WBEM_S_FALSE, WbemLocator,
    },
};
use windows::core::{BSTR, PCWSTR, w};

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        // SAFETY: paired with a successful initialize on this blocking thread.
        unsafe { CoUninitialize() };
    }
}

pub(super) struct Query {
    service: IWbemServices,
    // Fields drop in order, after the last local COM reference.
    _apartment: Apartment,
}
impl Query {
    pub(super) fn processes() -> Option<Self> {
        Self::open(r"ROOT\CIMV2")
    }
    pub(super) fn tcp() -> Option<Self> {
        Self::open(r"ROOT\StandardCimv2")
    }

    fn open(namespace: &str) -> Option<Self> {
        // SAFETY: no COM object crosses threads. Empty credentials use the
        // current user. Only the obtained local proxy gets this blanket.
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
            let apartment = Apartment;
            let locator: IWbemLocator =
                CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER).ok()?;
            let null = BSTR::new();
            let service = locator
                .ConnectServer(
                    &BSTR::from(namespace),
                    &null,
                    &null,
                    &null,
                    WBEM_FLAG_CONNECT_USE_MAX_WAIT.0,
                    &null,
                    None,
                )
                .ok()?;
            CoSetProxyBlanket(
                &service,
                RPC_C_AUTHN_WINNT,
                RPC_C_AUTHZ_NONE,
                PCWSTR::null(),
                RPC_C_AUTHN_LEVEL_CALL,
                RPC_C_IMP_LEVEL_IMPERSONATE,
                None,
                EOAC_NONE,
            )
            .ok()?;
            Some(Self {
                service,
                _apartment: apartment,
            })
        }
    }

    fn one(&self, query: &str) -> Option<IWbemClassObject> {
        // SAFETY: the enumerator, two initialized slots and count live for
        // the call. An incomplete or ambiguous snapshot authorizes nothing.
        unsafe {
            let results = self
                .service
                .ExecQuery(
                    &BSTR::from("WQL"),
                    &BSTR::from(query),
                    WBEM_FLAG_RETURN_IMMEDIATELY | WBEM_FLAG_FORWARD_ONLY,
                    None,
                )
                .ok()?;
            let mut slots = [None, None];
            let mut count = 0;
            let status = results.Next(1500, &mut slots, &mut count);
            if status.0 != WBEM_S_FALSE.0 || count != 1 {
                return None;
            }
            slots[0].take()
        }
    }

    fn property(&self, query: &str, name: PCWSTR) -> Option<VARIANT> {
        let row = self.one(query)?;
        let mut value = VARIANT::default();
        // SAFETY: names are static wide literals. VARIANT owns the result.
        unsafe { row.Get(name, 0, &mut value, None, None) }.ok()?;
        Some(value)
    }

    pub(super) fn parent(&self, pid: u32) -> Option<u32> {
        let request = format!("SELECT ParentProcessId FROM Win32_Process WHERE ProcessId={pid}");
        u32::try_from(&self.property(&request, w!("ParentProcessId"))?).ok()
    }

    pub(super) fn command(&self, pid: u32, parent: u32) -> Option<BSTR> {
        let request = format!(
            "SELECT CommandLine FROM Win32_Process WHERE ProcessId={pid} AND ParentProcessId={parent}"
        );
        BSTR::try_from(&self.property(&request, w!("CommandLine"))?).ok()
    }

    pub(super) fn matches(&self, pid: u32, client: u16, server: u16) -> bool {
        // State 5 is the provider's Established value (distinct from TCP_INFO_v0).
        let query = format!(
            "SELECT OwningProcess FROM MSFT_NetTCPConnection WHERE OwningProcess={pid} AND State=5 AND LocalAddress='127.0.0.1' AND LocalPort={client} AND RemoteAddress='127.0.0.1' AND RemotePort={server}"
        );
        self.property(&query, w!("OwningProcess"))
            .is_some_and(|value| u32::try_from(&value).ok() == Some(pid))
    }
}
