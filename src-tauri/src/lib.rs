mod acp_client;
mod agent_catalog;
mod agent_discovery;
mod agent_install;
mod api_endpoint;
mod api_test;
#[cfg(target_os = "macos")]
mod app_menu;
mod archive_zip;
mod audio_preview;
mod auth;
mod browser_sharing;
mod browser_workspace;
pub mod compute;
mod conversation_directory;
mod credentials;
mod data_reset;
mod dependency_install;
mod desktop_notifications;
mod diagnostics;
mod draft_attachment;
mod draft_exit;
mod file_access;
mod file_archive;
mod file_archive_commands;
mod file_copy_commands;
mod file_copy_jobs;
mod file_delivery;
mod file_delivery_commands;
mod file_read_check;
mod install_job;
mod installations;
mod interface_scale;
mod lifemodel;
mod logging;
#[cfg(target_os = "macos")]
mod macos_quit;
mod managed_paths;
mod managed_programs;
mod managed_update;
mod manual_auth;
pub mod meta_store;
mod node_runtime;
mod npm_release;
mod performance_trace;
#[cfg(test)]
mod platform_tests;
mod process_platform;
mod program_launch;
#[cfg(test)]
mod program_launch_tests;
mod project_index;
mod prompt_templates_commands;
mod pty;
pub mod shell_env;
mod storage_recovery;
mod supervisor;
#[cfg(test)]
mod test_support;
mod transport_security;
mod ui_transport;
mod update_feed;
mod update_metadata;
mod update_platform;
mod uv_runtime;
#[cfg(windows)]
mod windows_pipe;
#[cfg(windows)]
mod windows_process;
mod work_policy;
mod worktree_commands;
mod worktree_preparation_commands;
mod worktrees;

/// Process ownership helper dispatches before GUI, logging or Agent work.
pub fn run_process_helper_if_requested() -> Option<i32> {
    #[cfg(windows)]
    {
        windows_process::run_if_requested()
            .or_else(acp_client::official_preflight::helper_if_requested)
    }
    #[cfg(not(windows))]
    {
        None
    }
}

use tauri::{AppHandle, Manager};

fn activate_existing_instance(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn should_stop_agents(event: &tauri::RunEvent) -> bool {
    matches!(event, tauri::RunEvent::Exit)
}

fn dispatch_storage_command<R: tauri::Runtime>(
    invoke: tauri::ipc::Invoke<R>,
    dispatch: impl FnOnce(tauri::ipc::Invoke<R>) -> bool,
) -> bool {
    let storage = invoke
        .message
        .webview_ref()
        .app_handle()
        .try_state::<storage_recovery::StorageRecoveryState>();
    if !storage.is_some_and(|state| state.allows(invoke.message.command())) {
        invoke.resolver.reject("本机资料尚未就绪，请先完成资料恢复");
        return true;
    }
    let command = invoke.message.command();
    if matches!(command, "settings_get" | "settings_set") {
        let key = match invoke.message.payload() {
            tauri::ipc::InvokeBody::Json(payload) => {
                payload.get("key").and_then(serde_json::Value::as_str)
            }
            _ => None,
        };
        let Some(key) = key.filter(|key| meta_store::MetaStore::public_preference(key).is_ok())
        else {
            invoke.resolver.reject("请在账号与服务中查看或修改此设置");
            return true;
        };
        if command == "settings_set" && auth::settings_write_awaited_on_exit(key) {
            return auth::dispatch_exit_settings(invoke);
        }
    }
    dispatch(invoke)
}

fn startup_context() -> tauri::Context<tauri::Wry> {
    let mut context = tauri::generate_context!();
    let windows = &mut context.config_mut().app.windows;
    // Tauri creates the configured window before setup. Fit it to the Windows
    // work area including its title bar, without reapplying bounds on activation.
    if cfg!(windows)
        && let Some(main) = windows.iter_mut().find(|window| window.label == "main")
    {
        main.prevent_overflow = Some(tauri::utils::config::PreventOverflowConfig::Enable(true));
        main.center = true;
    }
    context
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    performance_trace::start();
    let context = startup_context();
    transport_security::ensure_rustls_crypto_provider();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(app_menu::create)
        .on_menu_event(app_menu::handle);
    builder
        .plugin(tauri_plugin_single_instance::init(
            |app, _arguments, _cwd| {
                activate_existing_instance(app);
            },
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(browser_workspace::BrowserWorkspace::default())
        .manage(browser_sharing::BrowserSharing::default())
        .manage(pty::PtyManager::default())
        .manage(draft_exit::DraftExit::default())
        .manage(file_copy_jobs::FileCopyJobs::default())
        .manage(worktrees::Worktrees::default())
        .manage(desktop_notifications::DesktopNotifications::default())
        .manage(diagnostics::DiagnosticsState::default())
        .manage(managed_update::ManagedUpdateAuthority::default())
        .setup(move |app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            #[cfg(windows)]
            let log_dir = app
                .path()
                .app_log_dir()
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            #[cfg(not(windows))]
            let log_dir = logging::default_log_dir();
            logging::init(&log_dir);
            logging::info(
                "app",
                format_args!("farfold {} started", env!("CARGO_PKG_VERSION")),
            );
            // Reap registered agent processes left behind by a crash or
            // force-quit before any connection work begins.
            supervisor::startup_cleanup(&app_data_dir);
            let connection_events = app.handle().clone();
            let acp_manager = acp_client::manager::AcpManager::new(
                logging::default_log_dir(),
                app_data_dir.clone(),
            )
            .with_resource_dir(app.path().resource_dir().ok())
            .with_status_sink(std::sync::Arc::new(move |status| {
                ui_transport::emit_event(&connection_events, "agent:status", status);
            }));
            for window in app.webview_windows().values() {
                acp_manager
                    .register_history_window(window)
                    .map_err(std::io::Error::other)?;
            }
            if !app.manage(acp_manager) {
                return Err(std::io::Error::other("acp manager is already initialized").into());
            }
            if !app.manage(agent_catalog::AgentCatalog::new(app_data_dir.clone())) {
                return Err(std::io::Error::other("agent catalog is already initialized").into());
            }
            if !app.manage(node_runtime::NodeRuntimeState::new(app_data_dir.clone())) {
                return Err(
                    std::io::Error::other("node runtime state is already initialized").into(),
                );
            }
            app.manage(storage_recovery::StorageRecoveryState::new(
                meta_store::MetaStore::default_path(&app_data_dir),
            ));
            // Storage errors stay in a limited recovery shell. Do not mount the
            // editable UI or expose commands that require a missing MetaStore.
            storage_recovery::initialize(app.handle())?;
            Ok(())
        })
        .invoke_handler(|invoke| {
            if !browser_workspace::caller_allowed(invoke.message.webview_ref()) {
                invoke.resolver.reject("此页面不能操作应用");
                return true;
            }
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                audio_preview::audio_preview_available,
                audio_preview::audio_preview_decode,
                storage_recovery::storage_recovery_status,
                storage_recovery::storage_recovery_retry,
                storage_recovery::storage_recovery_export,
                storage_recovery::storage_recovery_reveal,
                storage_recovery::storage_recovery_restore_preview,
                storage_recovery::storage_recovery_restore_apply,
                storage_recovery::storage_recovery_restore_receipt,
                storage_recovery::storage_recovery_restore_cancel,
                storage_recovery::storage_recovery_database_preview,
                storage_recovery::storage_recovery_database_apply,
                storage_recovery::storage_recovery_database_status,
                storage_recovery::storage_recovery_database_continue,
                storage_recovery::storage_recovery_database_cancel,
                storage_recovery::storage_recovery_database_restart,
                browser_sharing::browser_share_status,
                browser_sharing::browser_share_connect,
                browser_sharing::browser_share_allow,
                browser_sharing::browser_share_respond,
                browser_sharing::browser_share_stop,
                browser_workspace::tab_commands::browser_workspace_tabs,
                browser_workspace::tab_commands::browser_workspace_select,
                browser_workspace::remembered_pages::browser_pages_list,
                browser_workspace::remembered_pages::browser_pages_remember,
                browser_workspace::remembered_pages::browser_pages_forget,
                browser_workspace::remembered_pages::browser_pages_reopen,
                browser_workspace::browser_workspace_open,
                browser_workspace::browser_workspace_open_html,
                browser_workspace::preview_commands::browser_workspace_open_directory,
                browser_workspace::preview_commands::browser_workspace_open_development,
                browser_workspace::browser_workspace_clear_html_storage,
                browser_workspace::browser_workspace_navigate,
                browser_workspace::browser_workspace_resize,
                browser_workspace::browser_workspace_set_visible,
                browser_workspace::browser_workspace_snapshot,
                browser_workspace::browser_workspace_close,
                conversation_directory::app_default_working_directory,
                agent_catalog::catalog_list,
                agent_catalog::catalog_scan,
                agent_install::agent_register,
                agent_install::agent_add_custom,
                agent_install::agent_install,
                acp_client::preparation::agent_preparation,
                acp_client::preparation_actions::agent_preparation_action_run,
                acp_client::official_preflight::agent_official_readonly_check,
                acp_client::official_preflight::agent_official_readonly_check_cancel,
                dependency_install::agent_dependency_install,
                dependency_install::agent_dependency_cancel,
                install_job::agent_install_cancel,
                agent_install::agent_install_rollback,
                agent_install::agent_select_program,
                agent_install::agent_remove,
                data_reset::farfold_data_clear,
                installations::agent_installations,
                installations::space::agent_installation_space,
                acp_client::pi_sdk::agent_sdk_conversation_select,
                acp_client::copilot_sdk::agent_sdk_program_check,
                installations::agent_installation_select,
                installations::agent_installation_uninstall,
                acp_client::manager::agent_connect,
                acp_client::manager::agent_disconnect,
                acp_client::manager::agent_status,
                acp_client::manager::connection_retention::agent_connection_hold,
                acp_client::manager::connection_retention::agent_abandon_preparation,
                acp_client::session_commands::session_open,
                acp_client::draft_wait::session_cancel_waiting_draft,
                acp_client::delivery_flow::session_delivery_pull,
                acp_client::delivery_flow::session_delivery_ack,
                acp_client::delivery_flow::session_delivery_retire,
                acp_client::delivery_observation::session_delivery_observation_ack,
                acp_client::delivery_observation::session_delivery_observation_snapshot,
                acp_client::history_admission_commands::session_open_cancel_waiting,
                acp_client::history_admission_commands::session_history_delivery_ack,
                acp_client::active_prompt_commands::session_prompt_cancel,
                acp_client::session_fork::session_fork_current,
                acp_client::session_commands::session_prompt,
                acp_client::session_commands::session_codex_short_text,
                acp_client::session_commands::session_cancel,
                acp_client::session_commands::session_stop_task,
                acp_client::identity_read::session_identity_read,
                acp_client::workspace_access::session_workspace_access_status,
                acp_client::workspace_access::permission_rules::session_permission_rules,
                acp_client::workspace_access::decision::session_workspace_access_decide,
                acp_client::session_commands::session_set_config,
                acp_client::session_commands::session_confirm_config,
                acp_client::original_config::acp_review_original_session_config,
                acp_client::original_config::acp_confirm_original_session_config,
                acp_client::session_commands::session_set_mode,
                acp_client::session_commands::session_permission_respond,
                acp_client::session_commands::session_elicitation_respond,
                acp_client::session_commands::session_list,
                acp_client::history_search::history_search_capabilities,
                acp_client::history_search::history_search_start,
                acp_client::history_search::history_search_status,
                acp_client::history_search::history_search_cancel,
                acp_client::history_search::history_search_release,
                acp_client::session_discovery::session_discover,
                acp_client::session_discovery::session_import_preview,
                acp_client::session_discovery::session_read_preview,
                acp_client::session_discovery::session_import_commit,
                acp_client::session_discovery::session_import_close,
                acp_client::session_commands::session_close,
                acp_client::session_commands::session_check_unapproved_stopped_close,
                acp_client::session_commands::session_close_unapproved_stopped,
                acp_client::session_commands::session_check_unconfirmed_stop_close,
                acp_client::session_commands::session_close_unconfirmed_stop,
                acp_client::session_commands::prepare_failed_work_close,
                acp_client::session_commands::close_failed_work,
                acp_client::session_commands::session_detach_for_config_check,
                acp_client::session_commands::session_touch,
                acp_client::session_commands::session_meta_rename,
                acp_client::session_commands::session_meta_pin,
                acp_client::session_commands::session_meta_archive,
                acp_client::session_commands::session_delete,
                acp_client::session_commands::session_dismiss,
                acp_client::session_commands::session_index_list,
                manual_auth::auth_manual_get,
                manual_auth::auth_manual_set,
                manual_auth::auth_manual_run,
                compute::source::compute_verify_source,
                acp_client::compute_dispatch::preparation::compute_prepare,
                acp_client::compute_dispatch::preparation::compute_confirm_preparation,
                acp_client::compute_dispatch::preparation::compute_cancel_preparation,
                compute::commands::compute_resources,
                compute::commands::compute_set_access,
                compute::commands::compute_set_automatic,
                compute::commands::compute_set_paused,
                compute::commands::compute_set_scope,
                compute::commands::compute_set_global_limits,
                credentials::credential_list,
                api_test::api_models,
                api_test::api_test,
                api_test::api_test_cancel,
                acp_client::service_connection::service_capabilities,
                credentials::credential_save,
                credentials::credential_revoke,
                credentials::credential_delete,
                auth::auth_methods,
                auth::auth_key_save,
                auth::auth_run,
                acp_client::auth_connection::auth_recheck,
                acp_client::auth_connection::auth_refresh,
                auth::auth_cancel,
                auth::auth_confirm_browser,
                auth::auth_end,
                auth::agent_logout,
                work_policy::agent_work_get,
                work_policy::agent_work_set,
                auth::settings_get,
                auth::settings_set,
                prompt_templates_commands::prompt_templates_save,
                worktree_commands::worktree_inspect,
                worktree_preparation_commands::worktree_preparation_inspect,
                worktree_preparation_commands::worktree_preparation_validate,
                worktree_commands::worktree_recycle_inspect,
                worktree_commands::worktree_recycle_prepare,
                worktree_commands::worktree_recycle_check,
                worktree_commands::worktree_remove_inspect,
                worktree_commands::worktree_remove_prepare,
                worktree_commands::worktree_remove_confirm,
                worktree_commands::worktree_recovery_check,
                worktree_commands::worktree_recover_prepare,
                worktree_commands::worktree_refs,
                worktree_commands::worktree_list,
                worktree_commands::worktree_prepare_create,
                worktree_commands::worktree_start,
                worktree_commands::worktree_status,
                worktree_commands::worktree_cancel,
                worktree_commands::worktree_recheck,
                worktree_commands::worktree_acknowledge,
                worktree_commands::worktree_adopt,
                worktree_commands::worktree_check_location,
                worktree_commands::worktree_forget,
                desktop_notifications::desktop_notifications_get,
                desktop_notifications::desktop_notifications_set,
                desktop_notifications::desktop_notification_view_order,
                desktop_notifications::desktop_notification_view,
                desktop_notifications::desktop_notification_submit,
                desktop_notifications::desktop_notification_test,
                interface_scale::interface_scale_apply,
                desktop_notifications::desktop_notification_withdraw,
                desktop_notifications::desktop_notification_take_pending,
                pty::pty_spawn,
                pty::pty_write,
                pty::pty_resize,
                pty::pty_await,
                pty::pty_close,
                acp_client::extension_inventory::agent_extension_capabilities,
                acp_client::extension_inventory::agent_extension_inventory_read,
                acp_client::extension_inventory::agent_extension_inventory_status,
                acp_client::extension_inventory::agent_extension_inventory_cancel,
                acp_client::plugin_management::agent_plugin_sources_read,
                acp_client::plugin_management::agent_plugin_inventory_read,
                acp_client::plugin_management::agent_plugin_change_inspect,
                acp_client::plugin_management::agent_plugin_change_confirm,
                acp_client::plugin_management::agent_plugin_change_recheck,
                acp_client::plugin_management::agent_plugin_operation_status,
                acp_client::plugin_management::agent_plugin_operation_cancel,
                acp_client::skill_management::agent_skill_change_inspect,
                acp_client::skill_management::agent_skill_change_confirm,
                acp_client::skill_management::agent_skill_change_status,
                acp_client::skill_management::agent_skill_change_cancel,
                acp_client::skill_management::agent_skill_change_recheck,
                acp_client::skill_management::skill_preference_remove::agent_skill_preference_remove_inspect,
                acp_client::skill_management::skill_preference_remove::agent_skill_preference_remove_confirm,
                acp_client::skill_management::skill_preference_remove::agent_skill_preference_remove_status,
                acp_client::skill_management::skill_preference_remove::agent_skill_preference_remove_cancel,
                acp_client::skill_management::skill_preference_remove::agent_skill_preference_remove_recheck,
                acp_client::session_tools::session_tools_read,
                acp_client::session_tools::session_tools_status,
                acp_client::session_tool_changes::session_tool_change_start,
                acp_client::session_tool_changes::session_tool_change_status,
                acp_client::session_tool_changes::session_tool_change_items,
                acp_client::session_tool_recovery::session_tool_recovery_inspect,
                acp_client::session_tool_recovery::session_tool_recovery_confirm,
                acp_client::skill_management::mcp::agent_mcp_change_inspect,
                acp_client::skill_management::mcp::agent_mcp_change_confirm,
                acp_client::skill_management::mcp::agent_mcp_change_status,
                acp_client::skill_management::mcp::agent_mcp_change_cancel,
                acp_client::skill_management::mcp::agent_mcp_change_recheck,
                acp_client::skill_management::mcp_add::agent_mcp_add_inspect,
                acp_client::skill_management::mcp_add::agent_mcp_add_confirm,
                acp_client::skill_management::mcp_add::agent_mcp_add_status,
                acp_client::skill_management::mcp_add::agent_mcp_add_cancel,
                acp_client::skill_management::mcp_add::agent_mcp_add_recheck,
                acp_client::skill_management::mcp_remove::agent_mcp_remove_inspect,
                acp_client::skill_management::mcp_remove::agent_mcp_remove_confirm,
                acp_client::skill_management::mcp_remove::agent_mcp_remove_status,
                acp_client::skill_management::mcp_remove::agent_mcp_remove_cancel,
                acp_client::skill_management::mcp_remove::agent_mcp_remove_recheck,
                project_index::project_files,
                project_index::project_files_cancel,
                project_index::project_file_read,
                file_delivery_commands::file_delivery_inspect,
                file_delivery_commands::file_delivery_inspect_selected,
                file_delivery_commands::file_delivery_check_revision,
                file_delivery_commands::file_delivery_inspect_text,
                file_delivery_commands::file_delivery_check_text_revision,
                file_delivery_commands::file_delivery_read_text,
                file_delivery_commands::file_delivery_read_text_block,
                file_delivery_commands::file_delivery_read_visual,
                file_delivery_commands::file_delivery_read_workbook,
                file_delivery_commands::file_delivery_read_workbook_search,
                file_delivery_commands::file_delivery_read_docx,
                file_delivery_commands::file_delivery_read_docx_search,
                file_delivery_commands::file_delivery_read_pptx,
                file_delivery_commands::file_delivery_read_pptx_search,
                file_delivery_commands::file_delivery_read_pdf_input,
                file_delivery_commands::file_delivery_read_pdf_search,
                file_archive_commands::file_archive_prepare,
                file_archive_commands::file_archive_start,
                file_archive_commands::file_archive_status,
                file_archive_commands::file_archive_cancel,
                file_archive_commands::file_archive_release,
                file_copy_commands::file_copy_prepare,
                file_copy_commands::file_copy_start,
                file_copy_commands::file_copy_status,
                file_copy_commands::file_copy_cancel,
                file_copy_commands::file_copy_release,
                file_delivery_commands::file_delivery_export_text,
                file_delivery_commands::file_delivery_open,
                file_delivery_commands::file_delivery_open_selected_location,
                file_delivery_commands::file_delivery_reveal_selected_location,
                file_delivery_commands::file_delivery_reveal,
                file_delivery_commands::file_delivery_reveal_location,
                draft_attachment::draft_attachment_check,
                draft_attachment::draft_attachment_image,
                draft_attachment::draft_attachment_audio_candidate,
                draft_attachment::draft_attachment_audio,
                draft_exit::app_drafts_ready,
                draft_exit::app_exit_after_save,
                draft_exit::app_exit_cancel,
                ui_transport::app_initial_snapshot,
                diagnostics::diagnostics_preview,
                diagnostics::export_diagnostics,
                managed_update::managed_update_snapshot,
                managed_update::managed_update_check,
                managed_update::managed_update_install,
                performance_trace::host_performance_origin,
                performance_trace::host_performance_sample,
            ];
            dispatch_storage_command(invoke, handler)
        })
        .build(context)
        .expect("failed to build Farfold")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            macos_quit::handle(app, &event);
            browser_workspace::handle_run_event(app, &event);
            desktop_notifications::handle_run_event(&event);
            draft_exit::handle(app, &event);
            storage_recovery::handle_run_event(app, &event);
            if let tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::Destroyed,
                ..
            } = &event
            {
                let _ = app
                    .state::<acp_client::manager::AcpManager>()
                    .release_window_holds(label);
            }
            if should_stop_agents(&event) {
                app.state::<acp_client::manager::AcpManager>()
                    .stop_for_shutdown();
                app.state::<pty::PtyManager>().stop_for_shutdown();
            }
        });
}

/// Dispatch the private MCP transport before any normal application setup.
pub fn run_browser_helper_if_requested() -> Option<i32> {
    browser_sharing::run_helper_if_requested()
}

#[cfg(test)]
mod tests {
    use super::should_stop_agents;
    use serde_json::Value;

    #[test]
    fn agents_stop_on_the_final_run_event() {
        assert!(should_stop_agents(&tauri::RunEvent::Exit));
        assert!(!should_stop_agents(&tauri::RunEvent::Ready));
    }

    #[test]
    fn startup_requests_work_area_fitting_only_on_windows() {
        let context = super::startup_context();
        let main = context
            .config()
            .app
            .windows
            .iter()
            .find(|window| window.label == "main")
            .expect("startup window");
        assert!(main.create && main.resizable && !main.maximized && !main.fullscreen);
        assert_eq!(main.center, cfg!(windows));
        assert_eq!(
            main.prevent_overflow,
            cfg!(windows).then_some(tauri::utils::config::PreventOverflowConfig::Enable(true))
        );
    }

    #[test]
    fn default_build_supplies_a_non_null_updater_plugin_config() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json should remain valid JSON");
        let updater = config.pointer("/plugins/updater").expect(
            "the updater plugin needs an object even when release infrastructure is absent",
        );
        assert!(updater.is_object());
        assert_eq!(updater.pointer("/endpoints"), Some(&Value::Array(vec![])));
        assert_eq!(
            updater.pointer("/pubkey"),
            Some(&Value::String(String::new()))
        );
        assert_eq!(updater.pointer("/dangerousInsecureTransportProtocol"), None);
        assert_eq!(updater.pointer("/dangerousAcceptInvalidCerts"), None);
        assert_eq!(updater.pointer("/dangerousAcceptInvalidHostnames"), None);
    }

    #[test]
    fn bundle_resources_carry_no_agent_payloads() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json should remain valid JSON");
        let resources = config
            .pointer("/bundle/resources")
            .and_then(Value::as_object)
            .expect("bundle resources should be an object");
        for key in resources.keys() {
            assert!(
                !key.contains("adapter") && !key.contains("runtime") && !key.contains("scripts"),
                "bundled resource should not ship agent payloads: {key}"
            );
        }
        assert_eq!(config.pointer("/bundle/externalBin"), None);
    }
}
