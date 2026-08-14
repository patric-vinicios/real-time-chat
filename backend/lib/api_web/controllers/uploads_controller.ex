defmodule ApiWeb.UploadsController do
  @moduledoc """
  Serving uploaded image files with proper MIME types and authorization.

  Images are only served to users who share a conversation with the message sender.
  Cache headers are set to immutable since images are stored with UUID names and never change.
  """

  use ApiWeb, :controller

  alias Api.Messages

  action_fallback ApiWeb.FallbackController

  @doc "`GET /api/uploads/:image_id` — retrieve an image file by ID."
  @spec show(Plug.Conn.t(), map()) :: Plug.Conn.t() | {:error, term()}
  def show(conn, %{"image_id" => image_id}) do
    with {:ok, file_path} <- Messages.get_upload_file(image_id),
         {:ok, _} <- authorize_image_access(conn.assigns.current_user, image_id) do
      serve_image(conn, file_path)
    end
  end

  # Retrieve image metadata and verify the caller shares a conversation with the message sender
  defp authorize_image_access(user, image_id) do
    case Messages.get_image_with_message(image_id) do
      nil ->
        {:error, :not_found}

      image ->
        # Get the message to find its sender and conversation
        if user_shares_conversation?(user, image.message.conversation_id, image.message.sender_id) do
          {:ok, image}
        else
          {:error, :unauthorized}
        end
    end
  end

  # Check if the user participates in the conversation
  defp user_shares_conversation?(user, conversation_id, _sender_id) do
    case Api.Conversations.get_conversation(user, conversation_id) do
      nil -> false
      _conversation -> true
    end
  end

  defp serve_image(conn, file_path) do
    content_type = file_to_content_type(file_path)

    conn
    |> put_resp_header("content-type", content_type)
    |> put_resp_header("cache-control", "public, max-age=31536000, immutable")
    |> send_file(200, file_path)
  end

  defp file_to_content_type(path) do
    case Path.extname(path) do
      ".jpg" -> "image/jpeg"
      ".png" -> "image/png"
      ".gif" -> "image/gif"
      ".webp" -> "image/webp"
      _ -> "application/octet-stream"
    end
  end
end
