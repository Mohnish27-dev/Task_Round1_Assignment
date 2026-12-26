/**
 * One visible hiring query at a time. Session and role come from the server,
 * never the UI. Only JSON goes into the store, never files or upload tickets.
 */
import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import api from "@/utils/Axios/AxiosInstance";

const initialState = {
  data: null,
  query: null,
  requestId: null,
  isLoading: false,
  polling: false,
  error: null,
  saving: false,
  saveError: null,
};

function failure(error, fallback) {
  if (error.response?.status === 401) {
    window.location.replace("/login");
    return "Your session has expired. Sign in again.";
  }
  const message = error.response?.data?.message;
  return typeof message === "string" && error.response.status < 500 ? message : fallback;
}

/** Fetch one server-paginated list or one opening with its visible profiles. */
export const fetchHiring = createAsyncThunk(
  "hiring/fetch",
  async ({ query }, { signal, rejectWithValue }) => {
    try {
      const { data } = await api.get(query, { signal, timeout: 10000 });
      return data;
    } catch (error) {
      return rejectWithValue(failure(error, "Could not load the openings. Please try again."));
    }
  },
  {
    condition: ({ query, refresh }, { getState }) => {
      const state = getState().hiring;
      // A completed write from an unmounted page cannot replace the next route.
      if (refresh) return state.query === query;
      // Revisiting a route shows its last data and always checks for newer data.
      return state.query !== query || !state.isLoading;
    },
  }
);

/** Reserve names, then send the entire batch to the authenticated backend. */
export const submitProfiles = createAsyncThunk(
  "hiring/submit",
  async ({ openingId, files }, { rejectWithValue }) => {
    const base = `/vendor/openings/${encodeURIComponent(openingId)}/profiles`;
    try {
      const { data } = await api.post(`${base}/presign`, {
        files: files.map(({ name, size }) => ({ name, size })),
      }, { timeout: 10000 });
      const body = new FormData();
      body.append("ticket", data.ticket);
      files.forEach(file => body.append("files", file));
      await api.post(`${base}/upload`, body, { timeout: 60000 });
    } catch (error) {
      return rejectWithValue(failure(error, "Could not confirm the upload. Refresh the profiles before retrying."));
    }
  }
);

/** Submit a single decision or withdraw a pending vendor submission. */
export const updateProfile = createAsyncThunk(
  "hiring/updateProfile",
  async ({ id, action }, { rejectWithValue }) => {
    try {
      if (action === "delete") {
        await api.delete(`/vendor/profiles/${id}`, { timeout: 10000 });
      } else {
        await api.post(`/hiring-manager/profiles/${id}/${action}`, {}, { timeout: 10000 });
      }
    } catch (error) {
      return rejectWithValue(failure(error, "Could not confirm this change. Refresh the profiles and try again."));
    }
  }
);

const hiringSlice = createSlice({
  name: "hiring",
  initialState,
  reducers: {
    resetHiring: () => initialState,
    clearError(state) {
      state.error = null;
      state.saveError = null;
    },
  },
  extraReducers(builder) {
    builder
      .addCase(fetchHiring.pending, (state, { meta }) => {
        if (state.query !== meta.arg.query) state.data = null;
        state.query = meta.arg.query;
        state.requestId = meta.requestId;
        state.isLoading = true;
        state.polling = Boolean(meta.arg.polling);
        if (!state.data) state.error = null;
      })
      .addCase(fetchHiring.fulfilled, (state, { meta, payload }) => {
        // A slow earlier request must not replace the current page or search.
        if (meta.requestId !== state.requestId) return;
        state.isLoading = false;
        state.error = null;
        state.data = payload;
      })
      .addCase(fetchHiring.rejected, (state, { meta, payload }) => {
        if (meta.requestId !== state.requestId) return;
        state.isLoading = false;
        // Keep what the user is reading. The page reports a failed refresh inline.
        state.error = payload;
      });
    builder.addCase(submitProfiles.fulfilled, state => {
      state.saving = false;
    });
    // Show a confirmed decision at once. The refresh that follows brings the rest.
    builder.addCase(updateProfile.fulfilled, (state, { meta: { arg: { id, action } } }) => {
      state.saving = false;
      const profile = state.data?.profiles?.find(item => item.id === id);
      if (!profile) return;
      if (action === "delete") state.data.profiles = state.data.profiles.filter(item => item.id !== id);
      else profile.status = action === "shortlist" ? "SHORTLISTED" : "REJECTED";
    });
    for (const operation of [submitProfiles, updateProfile]) {
      builder
        .addCase(operation.pending, state => {
          state.saving = true;
          state.saveError = null;
        })
        .addCase(operation.rejected, (state, { payload }) => {
          state.saving = false;
          state.saveError = payload;
        });
    }
  },
});

export const { clearError, resetHiring } = hiringSlice.actions;
export const selectHiring = state => state.hiring;
export default hiringSlice.reducer;
