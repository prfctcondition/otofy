import React from 'react';
import { Disc, Sparkles, User, Play } from 'lucide-react';
import type { ArtistDetails } from '../types';
import { PlaceholderArtwork } from './PlaceholderArtwork';

interface ArtistDiscographySectionProps {
  details: ArtistDetails;
  onSelectAlbum: (browseId?: string, albumTitle?: string, artistName?: string, source?: 'YT' | 'SC') => void;
  onSelectArtist: (artistName: string, source?: 'YT' | 'SC', browseId?: string) => void;
}

export const ArtistDiscographySection: React.FC<ArtistDiscographySectionProps> = ({
  details,
  onSelectAlbum,
  onSelectArtist,
}) => {
  const hasAlbums = details.albums && details.albums.length > 0;
  const hasSingles = details.singles && details.singles.length > 0;
  const hasRelated = details.relatedArtists && details.relatedArtists.length > 0;
  const hasBio = Boolean(details.bio && details.bio.trim().length > 0);

  if (!hasAlbums && !hasSingles && !hasRelated && !hasBio) {
    return null;
  }

  const defaultArtistArt = details.avatarUrl || details.topTracks?.[0]?.artworkUrl;

  return (
    <div className="w-full px-6 py-8 space-y-8 select-none">
      {/* Albums & Discography Shelf */}
      {hasAlbums && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#142347] dark:text-white flex items-center gap-2">
              <Disc size={18} className="text-[#142347] dark:text-white" />
              Albums & Discography
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-[#142347] dark:text-white">
                {details.albums.length}
              </span>
            </h3>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {details.albums.map((album, idx) => {
              const albumSource = album.source || (album.browseId && /^\d+$/.test(album.browseId) ? 'SC' : details.source || 'YT');
              return (
                <div
                  key={album.browseId || `album-${idx}`}
                  onClick={() => onSelectAlbum(album.browseId, album.title, details.artist, albumSource)}
                  className="group relative flex flex-col p-3 rounded-2xl bg-white/75 dark:bg-white/[0.04] hover:bg-white/90 dark:hover:bg-white/[0.09] border border-white/80 dark:border-white/10 hover:border-white dark:hover:border-white/20 shadow-[0_4px_16px_rgba(0,0,0,0.03)] dark:shadow-none hover:shadow-[0_12px_32px_rgba(0,0,0,0.08)] transition-colors duration-200 cursor-pointer"
                >
                  {/* Album Cover Art */}
                  <div className="relative w-full aspect-square rounded-xl overflow-hidden bg-slate-900 border border-white/80 dark:border-white/10 shadow-sm mb-2.5">
                    <PlaceholderArtwork
                      icon="disc"
                      imageUrl={album.artworkUrl || defaultArtistArt}
                      gradientFrom="#3B82F6"
                      gradientTo="#1E1B4B"
                      size="100%"
                      rounded="rounded-none"
                      className="w-full h-full group-hover:scale-105 transition-transform duration-300"
                    />

                    {/* Play Button Overlay */}
                    <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <div className="w-10 h-10 rounded-full bg-white dark:bg-white text-[#142347] dark:text-black flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-transform cursor-pointer">
                        <Play size={16} fill="currentColor" className="ml-0.5" />
                      </div>
                    </div>
                  </div>

                  {/* Album Info */}
                  <span className="text-xs font-bold text-[#142347] dark:text-white truncate leading-tight group-hover:text-black dark:group-hover:text-white transition-colors" title={album.title}>
                    {album.title}
                  </span>
                  <span className="text-[11px] text-[#64748B] dark:text-white/70 mt-0.5">
                    {album.year ? `${album.type || 'Album'} • ${album.year}` : (album.type || 'Album')}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Singles & EPs Shelf */}
      {hasSingles && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#142347] dark:text-white flex items-center gap-2">
              <Sparkles size={18} className="text-[#142347] dark:text-white" />
              Singles & EPs
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-[#142347] dark:text-white">
                {details.singles!.length}
              </span>
            </h3>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {details.singles!.map((single, idx) => {
              const singleSource = single.source || (single.browseId && /^\d+$/.test(single.browseId) ? 'SC' : details.source || 'YT');
              return (
                <div
                  key={single.browseId || `single-${idx}`}
                  onClick={() => onSelectAlbum(single.browseId, single.title, details.artist, singleSource)}
                  className="group relative flex flex-col p-3 rounded-2xl bg-white/75 dark:bg-white/[0.04] hover:bg-white/90 dark:hover:bg-white/[0.09] border border-white/80 dark:border-white/10 hover:border-white dark:hover:border-white/20 shadow-[0_4px_16px_rgba(0,0,0,0.03)] dark:shadow-none hover:shadow-[0_12px_32px_rgba(0,0,0,0.08)] transition-colors duration-200 cursor-pointer"
                >
                <div className="relative w-full aspect-square rounded-xl overflow-hidden bg-slate-900 border border-white/80 dark:border-white/10 shadow-sm mb-2.5">
                  <PlaceholderArtwork
                    icon="sparkles"
                    imageUrl={single.artworkUrl || defaultArtistArt}
                    gradientFrom="#DB2777"
                    gradientTo="#4C0519"
                    size="100%"
                    rounded="rounded-none"
                    className="w-full h-full group-hover:scale-105 transition-transform duration-300"
                  />
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <div className="w-10 h-10 rounded-full bg-white dark:bg-white text-[#142347] dark:text-black flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-transform cursor-pointer">
                      <Play size={16} fill="currentColor" className="ml-0.5" />
                    </div>
                  </div>
                </div>

                <span className="text-xs font-bold text-[#142347] dark:text-white truncate leading-tight group-hover:text-pink-700 dark:group-hover:text-pink-400 transition-colors" title={single.title}>
                  {single.title}
                </span>
                <span className="text-[11px] text-[#64748B] dark:text-white/70 mt-0.5">
                  {single.year ? `${single.type || 'Single'} • ${single.year}` : (single.type || 'Single')}
                </span>
              </div>
            );
          })}
          </div>
        </section>
      )}

      {/* Fans Might Also Like (Related Artists) */}
      {hasRelated && (
        <section className="space-y-3">
          <h3 className="text-base font-bold text-[#142347] dark:text-white flex items-center gap-2">
            <User size={18} className="text-[#142347] dark:text-white" />
            Fans Might Also Like
          </h3>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {details.relatedArtists!.map((rel, idx) => (
              <div
                key={rel.channelId || `rel-${idx}`}
                onClick={() => onSelectArtist(rel.name, details.source || 'YT', rel.channelId)}
                className="group flex flex-col items-center p-3 rounded-2xl bg-white/75 dark:bg-white/[0.04] hover:bg-white/90 dark:hover:bg-white/[0.09] border border-white/80 dark:border-white/10 hover:border-white dark:hover:border-white/20 shadow-[0_4px_16px_rgba(0,0,0,0.03)] dark:shadow-none hover:shadow-[0_12px_32px_rgba(0,0,0,0.08)] transition-colors duration-200 cursor-pointer text-center"
              >
                <div className="relative w-20 h-20 rounded-full overflow-hidden bg-slate-800 border-2 border-white dark:border-white/20 shadow-md mb-2 group-hover:scale-105 transition-transform duration-300">
                  <PlaceholderArtwork
                    icon="user"
                    imageUrl={rel.avatarUrl}
                    gradientFrom="#374151"
                    gradientTo="#1F2937"
                    size="100%"
                    rounded="rounded-full"
                    className="w-full h-full"
                  />
                </div>
                <span className="text-xs font-bold text-[#142347] dark:text-white truncate w-full group-hover:underline transition-colors" title={rel.name}>
                  {rel.name}
                </span>
                <span className="text-[10px] text-[#64748B] dark:text-white/70 mt-0.5 uppercase tracking-wider font-semibold">
                  Artist
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* About the Artist Bio Card */}
      {hasBio && (
        <section className="rounded-2xl p-5 bg-white/80 dark:bg-white/[0.04] border border-white/90 dark:border-white/10 shadow-[0_4px_20px_rgba(0,0,0,0.04)] space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#94A3B8] dark:text-white/60">
              About {details.artist}
            </h4>
            {details.subscribers && (
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-[#142347] dark:text-white border border-black/10 dark:border-white/10">
                {details.subscribers}
              </span>
            )}
          </div>
          <p className="text-xs leading-relaxed text-[#475569] dark:text-white/80 whitespace-pre-line max-h-48 overflow-y-auto pr-2">
            {details.bio}
          </p>
        </section>
      )}
    </div>
  );
};
