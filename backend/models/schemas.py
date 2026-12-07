"""Pydantic API schemas (request / response models)."""

from typing import Optional

from sqlmodel import SQLModel, Field


# ============================================
# Auth Schemas
# ============================================


class LoginRequest(SQLModel):
    username: str = Field(description="Username")
    password: str = Field(description="Password")


class LoginResponse(SQLModel):
    token: str
    username: str
    is_admin: bool
    must_change_password: bool = Field(
        default=False,
        description="True if the user must change their (default) password before using the app",
    )


class CreateUserRequest(SQLModel):
    username: str = Field(min_length=2, max_length=64, description="New username")
    password: str = Field(min_length=8, max_length=128, description="Password")


class UserInfo(SQLModel):
    id: int
    username: str
    is_admin: bool
    must_change_password: bool = Field(default=False)
    created_at: str


class ChangePasswordRequest(SQLModel):
    """Request body for changing password."""
    old_password: str = Field(description="Current password")
    new_password: str = Field(
        min_length=8, max_length=128, description="New password"
    )


# ============================================
# Media / Recommendation Schemas
# ============================================


class MediaRating(SQLModel):
    """A single media item with its user rating."""
    title: str = Field(description="Media title")
    rating: float = Field(ge=0.0, le=10.0, description="User rating (0-10)")
    year: Optional[int] = Field(None, description="Release year")
    genre: Optional[str] = Field(None, description="Genre(s)")
    media_type: Optional[str] = Field(None, description="Media type: 'movie' or 'tv'")


class WishlistItem(SQLModel):
    """A single media item for the wishlist (no rating)."""
    title: str = Field(description="Media title")
    year: Optional[int] = Field(None, description="Release year")
    genre: Optional[str] = Field(None, description="Genre(s)")
    tmdb_id: Optional[str] = Field(None, description="TMDB ID for dedup matching")
    original_title: Optional[str] = Field(
        None,
        description="Original-language title, used to recognize an item "
                    "already stored under a different localized title",
    )


class WishlistData(SQLModel):
    """Input data: list of items for the wishlist."""
    movies: list[WishlistItem]


class MarkAsWatchedRequest(SQLModel):
    """Request body for marking a wishlist item as watched."""
    rating: float = Field(ge=0.0, le=10.0, default=5.0, description="Rating after watching")


class MediaData(SQLModel):
    """Input data: list of media items with user ratings."""
    movies: list[MediaRating]


class StrategyParams(SQLModel):
    """Optional parameters for specific recommendation strategies."""
    mood: Optional[str] = Field(None, description="Mood description for mood-based recommendations")
    year_start: Optional[int] = Field(None, description="Start year for era-based recommendations")
    year_end: Optional[int] = Field(None, description="End year for era-based recommendations")
    target_genre: Optional[str] = Field(None, description="Target genre for explore-new-genre strategy")
    media_type: Optional[str] = Field(None, description="Filter: 'movie' or 'tv' to restrict to one type")
    playlist_id: Optional[int] = Field(None, description="Playlist ID for the playlist-fill strategy")


class RecommendationRequest(SQLModel):
    """Request body for generating recommendations."""
    movies: list[MediaRating]
    model: str = Field(
        default="deepseek",
        description="AI model to use: deepseek / openai / claude / gemini / zhipu / ollama / local",
    )
    count: int = Field(
        default=5, ge=1, le=20, description="Number of recommendations to generate"
    )
    strategy: str = Field(
        default="taste",
        description="Recommendation strategy: 'taste', 'classics', 'mood', 'era', 'gems', 'explore', 'playlist'",
    )
    strategy_params: Optional[StrategyParams] = Field(
        None, description="Optional parameters for the strategy"
    )
    lang: Optional[str] = Field(None, description="Target language hint: 'zh' or 'en'")


class MediaRecommendation(SQLModel):
    """A single media recommendation."""
    title: str
    year: Optional[int] = None
    genre: Optional[str] = None
    reason: str = Field(description="Why this is recommended")
    confidence: float = Field(
        ge=0.0, le=1.0, description="Confidence score 0-1"
    )
    media_type: Optional[str] = Field(
        None, description="Media type: 'movie' or 'tv'"
    )
    poster_url: Optional[str] = Field(
        None, description="Poster image URL from TMDB"
    )
    tmdb_id: Optional[str] = Field(
        None, description="TMDB ID for exact matching against library"
    )


class RecommendationResponse(SQLModel):
    """Response containing recommendations."""
    recommendations: list[MediaRecommendation]
    model_used: str
    source_count: int


class ConversationMessage(SQLModel):
    """A single message in the conversation history."""
    role: str = Field(description="'user' or 'assistant'")
    content: str = Field(description="Message content")


class FollowUpRequest(SQLModel):
    """Request body for follow-up conversation."""
    movies: list[MediaRating]
    previous_recommendations: list[MediaRecommendation]
    conversation: list[ConversationMessage] = Field(
        default_factory=list,
        description="Previous follow-up conversation history",
    )
    question: str = Field(description="The follow-up question")
    model: str = Field(default="deepseek", description="AI model to use")
    count: int = Field(
        default=3, ge=1, le=10,
        description="Number of new recommendations if requested",
    )
    lang: Optional[str] = Field(None, description="Target language hint: 'zh' or 'en'")


# ============================================
# Playlist (片单) Schemas
# ============================================


class PlaylistCreate(SQLModel):
    """Create a new playlist."""
    name: str = Field(min_length=1, max_length=100, description="Playlist name")
    description: Optional[str] = Field(None, max_length=500, description="Optional description")


class PlaylistUpdate(SQLModel):
    """Rename / update a playlist's metadata."""
    name: Optional[str] = Field(None, min_length=1, max_length=100, description="New name")
    description: Optional[str] = Field(None, max_length=500, description="New description")


class PlaylistItemInput(SQLModel):
    """Add an item to a playlist.

    Either provide ``media_id`` (references the user's media library)
    or the snapshot fields directly (for items searched externally).
    """
    media_id: Optional[int] = Field(None, description="Reference to a media_items row (optional)")
    title: Optional[str] = Field(None, max_length=255, description="Title (required when media_id is not provided)")
    year: Optional[int] = Field(None, description="Release year")
    genre: Optional[str] = Field(None, max_length=255, description="Genre(s)")
    media_type: Optional[str] = Field(None, description="'movie' or 'tv'")
    poster_url: Optional[str] = Field(None, max_length=500, description="Poster URL")
    overview: Optional[str] = Field(None, description="Overview")
    tmdb_id: Optional[str] = Field(None, max_length=50, description="TMDB ID for dedup")
    country: Optional[str] = Field(None, max_length=100, description="Country")
    note: Optional[str] = Field(None, max_length=500, description="Optional note")


class PlaylistItemUpdate(SQLModel):
    """Update a playlist item's note (and optionally metadata)."""
    note: Optional[str] = Field(None, max_length=500, description="Item note")
    title: Optional[str] = Field(None, max_length=255, description="Title")
    year: Optional[int] = Field(None, description="Release year")
    genre: Optional[str] = Field(None, max_length=255, description="Genre(s)")
    poster_url: Optional[str] = Field(None, max_length=500, description="Poster URL")


class PlaylistReorderRequest(SQLModel):
    """Reorder playlist items."""
    ordered_ids: list[int] = Field(description="Item IDs in the new order")


class PlaylistAINameRequest(SQLModel):
    """Generate an AI playlist name based on a single movie."""
    title: str = Field(description="Movie/TV title")
    year: Optional[int] = Field(None, description="Release year")
    genre: Optional[str] = Field(None, description="Genre(s)")
    overview: Optional[str] = Field(None, max_length=2000, description="Brief synopsis")
    media_type: Optional[str] = Field(None, description="'movie' or 'tv'")
    model: str = Field(
        default="deepseek", description="AI model to use: deepseek / openai / claude / gemini / zhipu / ollama / local"
    )
    lang: Optional[str] = Field(None, description="Target language hint: 'zh' or 'en'")


class PlaylistCategorizeRequest(SQLModel):
    """Ask AI which existing playlist(s) a single movie fits best."""
    title: str = Field(description="Movie/TV title")
    year: Optional[int] = Field(None, description="Release year")
    genre: Optional[str] = Field(None, description="Genre(s)")
    overview: Optional[str] = Field(None, max_length=2000, description="Brief synopsis")
    media_type: Optional[str] = Field(None, description="'movie' or 'tv'")
    model: str = Field(
        default="deepseek", description="AI model to use: deepseek / openai / claude / gemini / zhipu / ollama / local"
    )
    lang: Optional[str] = Field(None, description="Target language hint: 'zh' or 'en'")


class PlaylistCompleteRequest(SQLModel):
    """Generate an AI 'completion plan' — items a playlist is missing."""
    model: str = Field(
        default="deepseek", description="AI model to use: deepseek / openai / claude / gemini / zhipu / ollama / local"
    )
    lang: Optional[str] = Field(None, description="Target language hint: 'zh' or 'en'")
    count: int = Field(
        default=6, ge=1, le=12,
        description="Number of recommended completion items to generate",
    )

