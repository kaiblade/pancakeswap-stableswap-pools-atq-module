import fetch from "node-fetch";
import { ContractTag, ITagService } from "atq-types";

const SUBGRAPH_URLS: Record<string, { decentralized: string }> = {
  // All endpoints below correspond to the official PancakeSwap StableSwap subgraphs on https://developer.pancakeswap.finance/apis/subgraph.
  
  // BSC
  "56": {
    decentralized:
      "https://gateway-arbitrum.network.thegraph.com/api/[api-key]/deployments/id/QmdDJpuigWY5htazwqWAZyG1k3pY79GHRoZESKN2DrqAu3",
  },
  // Arbitrum One
  "42161": {
    decentralized:
      "https://gateway-arbitrum.network.thegraph.com/api/[api-key]/deployments/id/QmZd7ew6pgSn3BA1zPKJ5GC3iRRtYezMNcADpcHnpPAdju",
  },
};

const PROTOCOL_NETWORKS: Record<string, { network: string }> = {
  "56": {
    network:
      "BSC",
  },
  "42161": {
    network:
      "Arbitrum One",
  },
};


interface Pair {
  id: string;
  name: string;
}

interface GraphQLData {
  pairs: Pair[];
}

interface GraphQLResponse {
  data?: GraphQLData;
  errors?: { message: string }[];
}

// defining headers for query
const headers: Record<string, string> = {
  "Content-Type": "application/json",
  Accept: "application/json",
};

const GET_PAIRS_QUERY = `
  query GetPairs($lastId: Bytes!) {
    pairs(
      first: 1000,
      orderBy: id,
      orderDirection: asc,
      where: { id_gt: $lastId }
    ) {
      id
      name
    }
  }
`;

function isError(e: unknown): e is Error {
  return (
    typeof e === "object" &&
    e !== null &&
    "message" in e &&
    typeof (e as Error).message === "string"
  );
}

const camelCaseToSpaced = (input: string): string => {
  // This regular expression finds all occurrences where a lowercase letter or a number is directly followed by an uppercase letter and inserts a space between them.
  return input.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
};

async function fetchData(
  subgraphUrl: string,
  lastId: string
): Promise<Pair[]> {
  const response = await fetch(subgraphUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      query: GET_PAIRS_QUERY,
      variables: { lastId },
    }),
  });

  if (!response.ok) {
    throw new Error(`HTTP error: ${response.status}`);
  }

  const result = (await response.json()) as GraphQLResponse;
  if (result.errors) {
    console.error(`GraphQL query failed with ${result.errors.length} error(s)`);
    throw new Error(
      "GraphQL query failed - check network connectivity and API key"
    );
  }
  if (!result.data || !result.data.pairs) {
    throw new Error("No pairs data found.");
  }
  return result.data.pairs;
}

function prepareUrl(chainId: string, apiKey: string): string {
  const urls = SUBGRAPH_URLS[chainId];
  if (!urls || isNaN(Number(chainId))) {
    const supportedChainIds = Object.keys(SUBGRAPH_URLS).join(", ");

    throw new Error(
      `Unsupported or invalid Chain ID provided: ${chainId}. Only the following values are accepted: ${supportedChainIds}`
    );
  }
  return urls.decentralized.replace("[api-key]", encodeURIComponent(apiKey));
}

function truncateString(text: string, maxLength: number) {
  if (text.length > maxLength) {
    return text.substring(0, maxLength - 3) + "..."; // Subtract 3 for the ellipsis
  }
  return text;
}

function containsHtmlOrMarkdown(text: string): boolean {
  // Enhanced security validation
  const patterns = [
    /<[^>]+>/, // HTML tags
    /javascript:/i, // JavaScript protocol
    /data:/i, // Data protocol
    /vbscript:/i, // VBScript protocol
    /on\w+\s*=/i, // Event handlers (onclick, onload, etc.)
    /<script/i, // Script tags
    /&\w+;/, // HTML entities
    /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/, // Control characters
  ];

  return patterns.some((pattern) => pattern.test(text));
}

function isValidAddress(address: string): boolean {
  // Ethereum address validation: 42 chars, starts with 0x, hex only
  return /^0x[a-fA-F0-9]{40}$/.test(address);
}

// Local helper function used by returnTags
function transformPairsToTags(
  chainId: string,
  pairs: Pair[]
): ContractTag[] {
  const validpairs: Pair[] = [];

  pairs.forEach((pair) => {
    const pairNameInvalid =
      containsHtmlOrMarkdown(pair.name) || !pair.name;

    const addressInvalid = !isValidAddress(pair.id);
    
    

    if (
      pairNameInvalid ||
      addressInvalid
    ) {
      console.log(
        `pair rejected due to invalid content. pair ID: ${pair.id?.substring(
          0,
          10
        )}...`
      );
    } else {
      validpairs.push(pair);
    }
  });

  return validpairs.map((pair) => {
    // Public Name Tag must be at most 50 characters; we reserve 5 chars for " Pool" 
    
    const maxPairNameLength = 45;
    const truncatedPairName = truncateString(pair.name, maxPairNameLength);
    const pairName = pair.name.replace("Pair", "").trim();

  
    return {
      "Contract Address": `eip155:${chainId}:${pair.id}`,
      "Public Name Tag": `${truncatedPairName} Pool`,
      "Project Name": "PancakeSwap StableSwap",
      "UI/Website Link": "https://pancakeswap.finance/",
      "Public Note":  `PancakeSwap StableSwap's ${pairName} pool on ${PROTOCOL_NETWORKS[chainId].network} network`
    };

  });
  
}

// The main logic for this module
class TagService implements ITagService {
  // Using an arrow function for returnTags
  returnTags = async (
    chainId: string,
    apiKey: string
  ): Promise<ContractTag[]> => {
    // For Bytes-based IDs we must start with a valid minimal value (zero address)
    let lastId: string = "0x0000000000000000000000000000000000000000";
    let allTags: ContractTag[] = [];
    let isMore = true;

    const url = prepareUrl(chainId, apiKey);

    while (isMore) {
      try {
        const pairs = await fetchData(url, lastId);
        allTags.push(...transformPairsToTags(chainId, pairs));

        isMore = pairs.length === 1000;
        if (isMore) {
          lastId = pairs[pairs.length - 1].id;
        }
      } catch (error) {
        if (isError(error)) {
          console.error(`An error occurred: ${error.message}`);
          throw new Error(`Failed fetching data: ${error}`); // Propagate a new error with more context
        } else {
          console.error("An unknown error occurred.");
          throw new Error(
            "An unknown error occurred during fetch operation."
          ); // Throw with a generic error message if the error type is unknown
        }
      }
    }
    return allTags;
  };
}

// Creating an instance of TagService
const tagService = new TagService();

// Exporting the returnTags method directly
export const returnTags = tagService.returnTags;
