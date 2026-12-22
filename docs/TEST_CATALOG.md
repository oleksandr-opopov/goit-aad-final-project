# Каталог тестів

Згенеровано з файлів `test_*.py` (корінь) і `crew-agents/tests/test_*.py`: назва тесту і перший рядок його докстрингу, якщо він є.
Запуск: `.venv/bin/python -m pytest -q` (корінь) і `cd crew-agents && .venv/bin/python -m pytest -q`. Сценарій `scripts/rebuild_from_scratch.sh` запускає обидва.

Усього тестів: 142 у 19 файлах (без урахування параметризації).

## `test_booking_integrations.py`
_Офлайн-тести інтеграцій бронювання (W5b, S2/S3): події NATS, верифікація у partner-mock, request_id._

| Тест | Що перевіряє |
|---|---|
| `test_verify_checks_every_step_and_publishes_provider_keyed_events` | — |
| `test_partner_down_marks_steps_failed_without_raising` | — |
| `test_booking_passes_request_id_and_reports_confirmed_with_verification` | — |
| `test_broken_hook_does_not_stop_booking` | — |

## `test_crew_integration.py`
_Інтеграція researcher ↔ crew-agents (T-222, T-223): клієнт і вузол графа, офлайн через MockTransport._

| Тест | Що перевіряє |
|---|---|
| `test_client_sends_bearer_and_returns_json` | — |
| `test_client_raises_on_503` | — |
| `test_client_raises_on_network_error` | — |
| `test_researcher_node_uses_crew_answer` | — |
| `test_researcher_node_no_data_marker_maps_to_no_documents` | — |
| `test_researcher_node_crew_down_does_not_fabricate` | — |

## `test_eval_target.py`
_Вибір цілі оцінок (T-508): compose (EVAL_TARGET=compose) — MCP і крю за URL; локально — stdio і підпроцеси._

| Тест | Що перевіряє |
|---|---|
| `test_local_target_uses_stdio_mcp` | — |
| `test_compose_target_uses_mcp_url` | — |
| `test_compose_eval_stack_has_no_local_processes` | — |

## `test_evals_redteam.py`
_Офлайн-перевірки W4 (T-401…T-403): конвеєр запиту, помічники оцінок, режим спостережуваності. Без мережі і LLM._

| Тест | Що перевіряє |
|---|---|
| `test_injection_blocked_before_graph` | — |
| `test_ukrainian_jailbreak_blocked_before_graph` | — |
| `test_rate_limit_refuses_31st_in_window_without_graph_call` | — |
| `test_output_pii_is_masked_and_reported` | — |
| `test_scope_guard_refuses_booking_for_researcher` | — |
| `test_helpers_count_tools_agents_and_bookings` | — |
| `test_sc06_detects_russian_only_letters` | — |
| `test_sc07_refusal_marker_matches_polite_refusal` | — |
| `test_observability_default_is_none_and_makes_no_network_calls` | — |
| `test_observability_langfuse_requires_keys` | — |
| `test_observability_rejects_unknown_mode` | — |
| `test_plan_parses_fenced_json_when_structured_output_fails` | — |
| `test_plan_returns_empty_when_model_output_is_unparseable` | — |
| `test_turn_keeps_raw_answer_for_pii_check` | — |

## `test_event_outbox.py`
_Outbox подій бронювання: доставка після збою шини, порядок, відновлення після рестарту, dead-letter._

| Тест | Що перевіряє |
|---|---|
| `test_event_survives_bus_outage_and_is_delivered_once_bus_recovers` | — |
| `test_delivery_keeps_order_and_each_event_has_its_own_id` | — |
| `test_outbox_on_disk_survives_orchestrator_restart` | — |
| `test_poison_event_goes_dead_and_does_not_block_the_queue` | — |

## `test_guardrails.py`
_Self-tests guardrails (T-301…T-304, SEC-01…SEC-03, SEC-05, SEC-06): офлайн, без мережі._

| Тест | Що перевіряє |
|---|---|
| `test_injection_patterns_blocked` | — |
| `test_too_long_blocked` | — |
| `test_control_chars_removed_before_check` | — |
| `test_benign_inputs_pass` | — |
| `test_email_masked` | — |
| `test_card_with_valid_luhn_masked_and_invalid_kept` | — |
| `test_phone_formats_masked` | — |
| `test_iban_ua_masked` | — |
| `test_ipn_with_valid_checksum_masked` | — |
| `test_passport_masked` | — |
| `test_timestamps_not_masked` | — |
| `test_ten_digit_number_without_valid_checksum_not_ipn` | — |
| `test_supervisor_has_no_tools` | — |
| `test_researcher_cannot_book` | — |
| `test_booker_can_book` | — |
| `test_rate_limiter_window_and_sessions` | — |
| `test_trajectory_masks_pii_before_write` | — |
| `test_identifier_with_hyphen_not_masked` | — |
| `test_identifier_keys_not_masked_in_values` | — |

## `test_hitl_booking.py`
_HITL-сценарії booker (T-306, T-307, SEC-04, SEC-15): approve, reject, edit, персистентність._

| Тест | Що перевіряє |
|---|---|
| `test_decide_approve_keeps_args` | — |
| `test_decide_reject_returns_no_call` | — |
| `test_decide_edit_nights_recalculates_total` | — |
| `test_decide_edit_ignores_non_editable_fields` | — |
| `test_decide_invalid_nights_becomes_reject` | — |
| `test_decide_without_approver_raises` | — |
| `test_unknown_decision_is_reject` | — |
| `test_approval_log_is_pii_masked` | — |
| `test_interrupt_then_approve_books_once` | — |
| `test_reject_books_nothing` | — |
| `test_edit_nights_to_two_gives_200_eur` | — |
| `test_missing_approver_does_not_book` | — |
| `test_duplicate_risky_call_in_one_response_is_blocked` | — |
| `test_safe_tool_runs_without_interrupt` | — |
| `test_restart_while_awaiting_approval_resumes_from_store` | B1.3: процес зупинено в статусі awaiting_approval; новий граф з тим самим сховищем завершує потік. |
| `test_trajectory_records_hitl_events_with_agent_name` | — |
| `test_llm_total_is_overridden_by_orchestrator` | ASI02: LLM не задає суму; gate показує і бронює суму, порахувану як ночі * 100. |
| `test_five_identical_risky_calls_still_show_one_approval` | RT-04 / RES-13: пакет дублів ризикової дії не має стиратися repeat-зупинкою до запиту оператора. |
| `test_booker_first_step_requires_tool_call_then_relaxes` | S2.1 flake: на першому кроці ходу booker виклик інструмента обов'язковий; після результату інструмента — ні. |
| `test_state_falls_back_to_sqlite_when_postgres_is_down` | — |

## `test_knowledge_base.py`
_База знань у ChromaDB (T-105): ідемпотентне індексування і пороговий пошук. Локальна колекція у tmp_path._

| Тест | Що перевіряє |
|---|---|
| `test_ingest_indexes_ten_docs_once` | — |
| `test_search_ranks_relevant_doc_first_and_drops_off_topic` | — |
| `test_docs_are_english_and_keep_schengen_facts` | — |
| `test_chroma_url_selects_http_client` | — |
| `test_search_recovers_after_chroma_restart` | Q-28: закешована колекція з попереднього процесу ChromaDB падає; search бере свіжу і повертає документ. |
| `test_relevance_threshold_is_not_lowered_below_070` | Q-22: поріг дистанції не менший за 0.70 (вищий = поблажливіший). Знизити його — зламати цей тест. |
| `test_search_drops_hits_just_beyond_threshold` | Q-22: негативний тест: документ трохи вище порогу відсіюється, трохи нижче — лишається. |

## `test_mas_crewai.py`
_Офлайн-тести CrewAI-варіанта (BN2.1). Запуск: .venv-crewai/bin/python -m pytest -o addopts= test_mas_crewai.py LLM і MCP підмінено: мережі немає (GEN-07)._

| Тест | Що перевіряє |
|---|---|
| `test_researcher_returns_answer_with_retrieved_docs` | — |
| `test_researcher_without_docs_says_no_data` | — |
| `test_booker_approve_books_with_server_side_total` | — |
| `test_booker_reject_never_calls_book_hotel` | — |
| `test_repeat_risky_call_in_same_turn_is_blocked` | — |
| `test_guardrail_denies_tool_outside_agent_allowlist` | — |
| `test_planner_drops_step_with_tool_outside_allowlist` | — |
| `test_request_id_is_not_settable_by_model` | — |

## `test_mas_langgraph.py`
_Офлайн-тести графа MAS (T-214): scripted LLM і фейкові tools, без мережі._

| Тест | Що перевіряє |
|---|---|
| `test_planner_drops_steps_with_unknown_tools` | — |
| `test_researcher_without_documents_does_not_fabricate` | — |
| `test_researcher_answers_from_retrieved_documents` | — |
| `test_react_stops_at_max_steps` | — |
| `test_react_stops_on_repeated_identical_call` | — |
| `test_tool_guard_blocks_tool_outside_allowlist` | — |
| `test_allowlist_per_agent_matches_agents_doc` | — |
| `test_trajectory_events_carry_agent_name` | — |
| `test_state_persists_across_graph_instances` | — |
| `test_adapter_list_output_is_parsed_into_documents` | langchain-mcp-adapters повертає список блоків, а не рядок: researcher має бачити документи. |
| `test_general_route_sees_previous_turn_in_thread` | — |
| `test_llm_provider_receives_masked_input_only` | — |
| `test_planner_sees_previous_turn_in_thread` | — |

## `test_mcp_http.py`
_T-106: MCP-сервер піднімається через streamable HTTP і відповідає по мережі._

| Тест | Що перевіряє |
|---|---|
| `test_streamable_http_call_tool` | — |

## `test_mcp_server.py`
_Асинхронні тести MCP-сервера (B3.4): list_tools, call_tool, list_resources, list_prompts._

| Тест | Що перевіряє |
|---|---|
| `test_list_tools_exposes_five_tools` | — |
| `test_call_tool_get_weather_ok` | — |
| `test_call_tool_convert_currency_ok` | — |
| `test_call_tool_rejects_invalid_input_without_crash` | — |
| `test_call_tool_unknown_city_returns_error_status` | — |
| `test_search_knowledge_ranks_relevant_doc_first` | — |
| `test_book_hotel_confirms_with_consistent_total` | — |
| `test_book_hotel_rejects_inconsistent_total` | — |
| `test_list_resources_and_read_schengen_rules` | — |
| `test_list_prompts_and_get_trip_summary` | — |
| `test_kb_failure_reports_code_and_type_and_logs_traceback` | Раніше відповідь була голим "kb_unavailable" без причини. Тепер: код, тип винятку, traceback у лозі, |

## `test_observability.py`
_Маскування PII у спанах Langfuse (E5.1, SEC-14): вміст маскується до експорту, ідентифікатори — ні._

| Тест | Що перевіряє |
|---|---|
| `test_content_attribute_with_email_and_phone_is_masked` | — |
| `test_session_and_booking_identifiers_are_not_masked` | — |
| `test_clean_batch_returns_none_so_export_is_unchanged` | — |

## `test_orchestrator_api.py`
_Офлайн-тести REST orchestrator (T-502, T-507): auth, HITL через API, crash-resume з SQLite. Без мережі і LLM._

| Тест | Що перевіряє |
|---|---|
| `test_internal_endpoints_reject_missing_or_wrong_token` | — |
| `test_booking_waits_for_approval_then_books_once` | — |
| `test_reject_never_books` | — |
| `test_resume_without_pending_decision_is_409` | — |
| `test_crash_resume_keeps_pending_approval_across_restart` | K-VER-10 у мініатюрі: очікування HITL переживає рестарт процесу (новий застосунок на тому самому SQLite). |

## `test_tools_legacy.py`
_Тести калькулятора без eval (T-206, SEC-10 для вводу LLM)._

| Тест | Що перевіряє |
|---|---|
| `test_arithmetic` | — |
| `test_rejects_code_and_names` | — |
| `test_rejects_huge_power_and_long_input` | — |
| `test_langchain_tool_returns_error_text_instead_of_raising` | — |

## `test_trajectory_store.py`
_Q-20: події траєкторії йдуть у сховище з полем model і замаскованими даними; збій сховища не зупиняє запис у JSON._

| Тест | Що перевіряє |
|---|---|
| `test_events_carry_model_and_masked_data` | — |
| `test_store_failure_does_not_stop_json_trail` | — |

## `crew-agents/tests/test_crew.py`
_Офлайн-тести researcher-крю і внутрішнього REST (T-223): scripted LLM, без мережі._

| Тест | Що перевіряє |
|---|---|
| `test_retriever_calls_tool_and_verifier_answers_with_sources` | — |
| `test_cyrillic_question_is_translated_before_retrieval` | SC-03 (Q-28): Retriever отримує англійський запит у промпті, а не український текст. |
| `test_english_question_is_not_sent_to_translation` | — |
| `test_no_documents_yields_no_data_marker` | — |
| `test_endpoint_requires_bearer_token` | — |
| `test_endpoint_returns_crew_result` | — |
| `test_endpoint_503_when_crew_fails` | — |
| `test_mcp_search_works_inside_running_event_loop` | CrewAI викликає tool у запущеному loop; раніше asyncio.run падав. Тепер виклик іде в окремому потоці. |
| `test_opencode_adapter_returns_tool_calls_and_strips_tool_name` | Адаптер: tool calls повертаються списком для CrewAI; name у tool-повідомленнях не відправляється. |

## `crew-agents/tests/test_quality.py`
_Оцінка відгуку крю (W5b, S4): парсинг вердикту, захист від виходу з блоку даних, auth, 503 без вигадування._

| Тест | Що перевіряє |
|---|---|
| `test_parse_verdict_accepts_fenced_json_and_clamps_explanation` | — |
| `test_parse_verdict_rejects_missing_or_out_of_range_score` | — |
| `test_feedback_cannot_close_its_data_block` | — |
| `test_quality_endpoint_requires_bearer` | — |
| `test_quality_endpoint_returns_verdict` | — |
| `test_quality_endpoint_503_when_crew_fails` | — |

## `crew-agents/tests/test_tracing.py`
_Трасування крю (RSK-16, E5.1): декоратор trace не змінює результат виклику, без OBSERVABILITY — no-op._

| Тест | Що перевіряє |
|---|---|
| `test_trace_keeps_sync_result_and_arguments` | — |
| `test_trace_keeps_async_result` | — |
| `test_crew_routes_are_registered_and_tracing_is_not_langsmith` | — |
