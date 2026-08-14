defmodule ApiWeb.UploadsController do
  @moduledoc """
  Serves the bytes of an uploaded image.

  Access is decided in the domain by the same participation predicate that
  governs the message carrying the image. Ids are UUIDs and the bytes behind
  them never change, so the response is immutable.
  """

  use ApiWeb, :controller

  alias Api.Messages

  action_fallback ApiWeb.FallbackController

  # sobelow_skip ["Traversal.SendFile"]
  # The path comes from the upload directory's own listing, not from the request.
  @doc "`GET /api/uploads/:image_id` — the image bytes, for participants only."
  @spec show(Plug.Conn.t(), map()) :: Plug.Conn.t() | {:error, term()}
  def show(conn, %{"image_id" => image_id}) do
    with {:ok, image} <- Messages.fetch_image(conn.assigns.current_user, image_id) do
      conn
      |> put_resp_header("content-type", image.content_type)
      |> put_resp_header("cache-control", "public, max-age=31536000, immutable")
      |> send_file(200, image.path)
    end
  end
end
