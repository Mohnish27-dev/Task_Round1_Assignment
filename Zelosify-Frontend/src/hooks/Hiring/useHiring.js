/** Route-specific loading and mutation lifecycle for contract hiring. */
import { useCallback, useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import {
  clearError, fetchHiring, resetHiring, selectHiring, submitProfiles, updateProfile,
} from "@/redux/features/Hiring/hiringSlice";

/**
 * Keep only the active route's data visible and re-fetch after writes.
 * @param {string} query Role-specific API path including pagination.
 * @returns {object} Current response, loading/error states and async handlers.
 */
export default function useHiring(query) {
  const dispatch = useDispatch();
  const state = useSelector(selectHiring);
  const data = state.query === query ? state.data : null;
  const error = state.query === query ? state.error : null;
  const refresh = useCallback(() => dispatch(fetchHiring({ query, refresh: true })), [dispatch, query]);
  const reset = useCallback(() => dispatch(resetHiring()), [dispatch]);
  const dismissError = useCallback(() => dispatch(clearError()), [dispatch]);

  useEffect(() => {
    dispatch(fetchHiring({ query }));
  }, [dispatch, query]);

  // Only poll while a displayed profile is awaiting the agent.
  const waiting = data?.profiles?.some(profile =>
    ["PENDING", "PROCESSING"].includes(profile.recommendationState)
  );
  useEffect(() => {
    if (!waiting || state.isLoading || state.saving) return;
    const timer = setTimeout(() => dispatch(fetchHiring({ query, refresh: true, polling: true })), 3000);
    return () => clearTimeout(timer);
  }, [dispatch, query, waiting, state.isLoading, state.saving]);

  const submit = useCallback(async (openingId, files) => {
    await dispatch(submitProfiles({ openingId, files })).unwrap();
  }, [dispatch]);

  const decide = useCallback(async (id, action) => {
    try {
      await dispatch(updateProfile({ id, action })).unwrap();
    } finally {
      // Also after a failure: someone else may have reviewed or withdrawn it.
      refresh();
    }
  }, [dispatch, refresh]);

  return {
    data, error, isLoading: (state.isLoading && !state.polling) || state.query !== query,
    saving: state.saving, saveError: state.saveError,
    refresh, reset, dismissError, submit, decide,
  };
}
